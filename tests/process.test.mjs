import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {ProcessSupervisor} from '../dist/runtime/process.js';
import {ClaudeHostRunner} from '../dist/agents/session.js';
import {processControl,parsePs} from '../dist/runtime/process-control.js';

const {control}=await processControl();
const skip=control?false:'No supported process ownership mechanism on this host';

test('real OS process supervision records completion, redacts known tokens and preserves durable logs',{skip},async()=>{
 const db=new DatabaseSync(':memory:');const supervisor=new ProcessSupervisor(db);
 try{
  const child=await supervisor.launch({attemptId:'normal',executable:process.execPath,args:['-e','console.log("hello token-fixture");'],cwd:process.cwd(),deadlineMs:5000,redact:['token-fixture'],metadata:{purpose:'ordinary process fixture'}});
  const result=await child.completion;
  assert.equal(result.settled,true);assert.equal(result.outcome,'SUCCEEDED');
  const r=new ProcessSupervisor(db).get('normal');assert.equal(r.state,'EXITED');assert(r.pid);assert(r.endedAt);assert(r.lastOutputAt);
  assert.equal(supervisor.logs('normal')[0].line,'hello [REDACTED]');
 }finally{db.close();}
});
test('configured deadline settles actual process tree including a grandchild; no provider assumed',{skip},async()=>{
 const db=new DatabaseSync(':memory:');const supervisor=new ProcessSupervisor(db);
 try{
  const code="const {spawn}=require('node:child_process');const c=spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:'ignore'});console.log('GRANDCHILD '+c.pid);setInterval(()=>{},1000)";
  let grandchild;
  const child=await supervisor.launch({attemptId:'long',executable:process.execPath,args:['-e',code],cwd:process.cwd(),deadlineMs:3500,onLine:(s,l)=>{const m=/^GRANDCHILD (\d+)/.exec(l);if(m)grandchild=Number(m[1]);}});
  const result=await child.completion;
  assert.equal(result.settled,true);assert.equal(result.outcome,'FAILED');assert.equal(result.reason,'Session deadline exceeded');
  assert.equal(supervisor.get('long').state,'EXITED');
  assert(grandchild,'grandchild was started');
  assert.equal(await control.identity(grandchild),undefined);
 }finally{db.close();}
});
test('known missing executable is BLOCKED by actual capability probe, not a simulated session',async()=>{
 const db=new DatabaseSync(':memory:');const supervisor=new ProcessSupervisor(db);
 try{
  const runner=new ClaudeHostRunner(supervisor,undefined,undefined,{dataHome:process.cwd(),mcpUrl:'http://127.0.0.1/mcp',executable:'/nonexistent/factory-claude-cli'});
  const cap=await runner.probe();
  assert.equal(cap.available,false);assert.match(cap.reason,/not found/);assert.equal(supervisor.list().length,0);
 }finally{db.close();}
});
test('ps output of a POSIX host is parsed into pid, group, start and state',()=>{
 const rows=parsePs('  101    101 Thu Dec 24 04:00:01 2026 Ss\n  102    101 Thu Dec 24 04:00:02 2026 S+\n');
 assert.deepEqual(rows.map(r=>[r.pid,r.group,r.state]),[[101,101,'Ss'],[102,101,'S+']]);
 assert.equal(rows[0].start,'Thu Dec 24 04:00:01 2026');
});
