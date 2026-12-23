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
