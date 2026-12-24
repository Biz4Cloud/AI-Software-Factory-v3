#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { connect } from 'node:net';
import { open, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { dataHome, portFor, readEndpoint } from '../engine/home.js';
import { serve } from '../engine/server.js';
import { VERSION, type RuntimeStatus } from '../contracts/runtime.js';

const args = process.argv.slice(2);
const index = args.indexOf('--data-home');
let input: string | undefined;
if (index >= 0) {
  input = args[index + 1];
  if (!input || input.startsWith('--')) throw new Error('--data-home requires a path');
  args.splice(index, 2);
}
const jsonIndex = args.indexOf('--json');
let payload: unknown = {};
if (jsonIndex >= 0) {
  if (!args[jsonIndex + 1]) throw new Error('--json requires a JSON argument');
  payload = JSON.parse(args[jsonIndex + 1]!);
  args.splice(jsonIndex, 2);
}
const jsonFileIndex=args.indexOf('--json-file');
if(jsonFileIndex>=0){
  if(jsonIndex>=0||!args[jsonFileIndex+1])throw Error('Use only one of --json and --json-file PATH');
  payload=JSON.parse(await readFile(args[jsonFileIndex+1]!,'utf8'));
  args.splice(jsonFileIndex,2);
}
const command = args.join(' ');
const print = (data: unknown) => console.log(JSON.stringify(data));
async function call(home: string, path: string, method = 'GET'): Promise<RuntimeStatus | undefined> {
  const endpoint = await readEndpoint(home);
  if (!endpoint) return;
  try {
    const response = await fetch('http://127.0.0.1:' + endpoint.port + path, {
      method, headers: { authorization: 'Bearer ' + endpoint.token }, signal: AbortSignal.timeout(2000)
    });
    const body = await response.json() as { ok: boolean; data?: RuntimeStatus };
    if (!response.ok || !body.ok || body.data?.dataHome !== home) throw new Error('Unexpected runtime response');
    return body.data;
  } catch (e) {
    if (path === '/status') return { state: 'UNREACHABLE', version: VERSION, dataHome: home, now: new Date().toISOString(), reason: String(e) };
    throw e;
  }
}
async function listenerExists(port: number): Promise<boolean> {
  return new Promise(resolve => {
    const socket = connect({ host: '127.0.0.1', port });
    const done = (value: boolean) => { socket.destroy(); resolve(value); };
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
    socket.setTimeout(500, () => done(true));
  });
}
async function main() {
  if (command === '--version' || command === 'version') { print({ version: VERSION }); return; }
  const direct=args.length===2&&['plan','request','task','phase','workflow','decision','project','scheduler','session','delivery','service','external','report','overview'].includes(args[0]!);
  if ((args[0] === 'command' && args.length === 2)||direct) {
    const home = await dataHome(input);
    const endpoint = await readEndpoint(home);
    if (!endpoint) throw new Error('Runtime is stopped');
    const response = await fetch('http://127.0.0.1:' + endpoint.port + '/command', {
      method: 'POST', headers: { authorization: 'Bearer ' + endpoint.token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ command: direct?args.join('.'):args[1], input: payload }), signal: AbortSignal.timeout(10000)
    });
    const result = await response.json() as { ok: boolean };
    print(result);
    if (!response.ok || !result.ok) process.exitCode = 1;
    return;
  }
  if (!['runtime start', 'runtime status', 'runtime stop', 'runtime serve'].includes(command)) {
    print({ error: 'Usage: factory runtime start|status|stop or factory command <operation> [--json JSON|--json-file PATH] [--data-home PATH]' }); process.exitCode = 2; return;
  }
  const home = await dataHome(input);
  if (command === 'runtime serve') {
    const engine = await serve(home);
    for (const signal of ['SIGINT', 'SIGTERM'] as const) {
      process.once(signal, () => { void engine.stop().catch(e => { console.error(String(e)); process.exitCode = 1; }); });
    }
    return;
  }
  const previous = await call(home, '/status');
  if (command === 'runtime status') {
    print(previous ?? { state: 'STOPPED', version: VERSION, dataHome: home, now: new Date().toISOString() });
    return;
  }
  if (command === 'runtime stop') {
    if (!previous) { print({ state: 'STOPPED', dataHome: home }); return; }
    if (previous.state !== 'RUNNING' && previous.state !== 'RECOVERING' && previous.state !== 'STOPPING') throw new Error('Runtime unavailable; cannot confirm termination');
    await call(home, '/stop', 'POST');
    for (let n = 0; n < 50; n++) {
      if (!(await readEndpoint(home)) && !(await listenerExists(portFor(home)))) { print({ state: 'STOPPED', dataHome: home }); return; }
      await delay(100);
    }
    throw new Error('Runtime shutdown has not settled');
  }
  if (previous?.state === 'RUNNING' || previous?.state === 'RECOVERING' || previous?.state === 'STOPPING') { print(previous); return; }
  const out = await open(join(home, 'runtime.log'), 'a', 0o600);
  const child = spawn(process.execPath, [fileURLToPath(import.meta.url), 'runtime', 'serve', '--data-home', home], {
    detached: true, stdio: ['ignore', out.fd, out.fd], windowsHide: true
  });
  await out.close();
  let spawnError: Error | undefined;
  child.once('error', e => { spawnError = e; });
  child.unref();
  // A busy computer can need many seconds to start Node; an engine that ends by itself is noticed at once.
  for (const until = Date.now() + 15000; Date.now() < until;) {
    if (spawnError) throw spawnError;
    const current = await call(home, '/status');
    if (current?.state === 'RUNNING') { print(current); return; }
    if (child.exitCode !== null) break;
    await delay(100);
  }
  const recovering=await call(home,'/status');
  if(recovering?.state==='RECOVERING'){print(recovering);return;}
  const diagnostic = (await readFile(join(home, 'runtime.log'), 'utf8')).slice(-1200);
  throw new Error('Runtime did not start. ' + diagnostic);
}
main().catch(e => { print({ ok: false, error: { code: 'RUNTIME_ERROR', message: String(e) } }); process.exitCode = 1; });
