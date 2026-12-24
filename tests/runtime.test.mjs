import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as delay } from 'node:timers/promises';
import { portFor } from '../dist/engine/home.js';
const exec = promisify(execFile);
const cli = fileURLToPath(new URL('../dist/cli/main.js', import.meta.url));
test('runtime owns persistence, responds and survives restart', async () => {
  const home = await mkdtemp(join(tmpdir(), 'factory-test-'));
  const run = async (...args) => JSON.parse((await exec(process.execPath, [cli, ...args, '--data-home', home])).stdout);
  try {
    assert.equal((await run('runtime','status')).state,'STOPPED');
    const first = await run('runtime','start');
    assert.equal(first.state,'RUNNING');
    assert.equal((await run('runtime','start')).pid,first.pid);
    await assert.rejects(exec(process.execPath,[cli,'runtime','serve','--data-home',home]));
    assert.equal((await run('runtime','status')).pid,first.pid);
    assert.equal((await run('runtime','stop')).state,'STOPPED');
    const second = await run('runtime','start');
    assert.equal(second.state,'RUNNING');
    assert.notEqual(second.pid,first.pid);
    await run('runtime','stop');
    const db=new DatabaseSync(join(home,'factory.sqlite'),{readOnly:true});
    assert.equal(db.prepare("select count(*) as n from runtime_runs where outcome='STOPPED'").get().n,2);
    db.close();
  } finally {
    await run('runtime','stop').catch(()=>{});
    await delay(100);
    await rm(home,{recursive:true,force:true});
  }
});

test('domain command survives actual runtime restart', async () => {
  const home = await mkdtemp(join(tmpdir(), 'factory-domain-runtime-'));
  const run = async (...args) => JSON.parse((await exec(process.execPath, [cli, ...args, '--data-home', home])).stdout);
  const command = async (name,input) => (await run('command',name,'--json',JSON.stringify(input))).data;
  try {
    await run('runtime','start');
    const w=await command('workflow.create',{type:'PLAN',title:'Persistence check'});
    await run('runtime','stop');
    await run('runtime','start');
    assert.equal((await command('workflow.get',{id:w.id})).title,'Persistence check');
    assert.deepEqual((await command('scheduler.status',{})).reservations,[]);
    await assert.rejects(run('command','attempt.start','--json','{"id":"unknown"}'), e=>/engine-supervised/.test(e.stdout));
  } finally { await run('runtime','stop').catch(()=>{}); await rm(home,{recursive:true,force:true}); }
});

test('no data home gets a port that Windows may have reserved', () => {
  const ports = Array.from({ length: 3000 }, (_, i) => portFor('C:/home/' + i));
  assert(ports.every(p => p >= 20000 && p < 49152));
});
