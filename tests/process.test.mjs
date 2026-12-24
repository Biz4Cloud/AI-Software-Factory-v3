import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {ProcessSupervisor} from '../dist/runtime/process.js';
import {ClaudeHostRunner} from '../dist/agents/session.js';

test('real OS process supervision records completion, redacts known tokens and preserves durable logs',async()=>{
 if(process.platform!=='linux'){return;} // Linux process group supervision; NOT RUN on this OS
 const db=new DatabaseSync(':memory:');const supervisor=new ProcessSupervisor(db);
 try{
  const child=await supervisor.launch({attemptId:'normal',executable:process.execPath,args:['-e','console.log("hello token-fixture");'],cwd:process.cwd(),deadlineMs:5000,redact:['token-fixture'],metadata:{purpose:'ordinary process fixture'}});
  const result=await child.completion;
  assert.equal(result.settled,true);assert.equal(result.outcome,'SUCCEEDED');
  const r=new ProcessSupervisor(db).get('normal');assert.equal(r.state,'EXITED');assert(r.pid);assert(r.endedAt);assert(r.lastOutputAt);
  assert.equal(supervisor.logs('normal')[0].line,'hello [REDACTED]');
 }finally{db.close();}
});
test('configured deadline settles actual process group; no provider assumed',async()=>{
 if(process.platform!=='linux'){return;} // Linux process group supervision; NOT RUN on this OS
 const db=new DatabaseSync(':memory:');const supervisor=new ProcessSupervisor(db);
 try{
  const child=await supervisor.launch({attemptId:'long',executable:process.execPath,args:['-e','setInterval(()=>{},1000)'],cwd:process.cwd(),deadlineMs:250});
  const result=await child.completion;
  assert.equal(result.settled,true);assert.equal(result.outcome,'FAILED');assert.equal(result.reason,'Session deadline exceeded');
  assert.equal(supervisor.get('long').state,'EXITED');
 }finally{db.close();}
});
test('known missing executable is BLOCKED by actual capability probe, not a simulated session',async()=>{
 const db=new DatabaseSync(':memory:');const supervisor=new ProcessSupervisor(db);
 try{
  const runner=new ClaudeHostRunner(supervisor,undefined,undefined,{dataHome:process.cwd(),mcpUrl:'http://127.0.0.1/mcp',executable:'/nonexistent/factory-claude-cli'});
  const cap=await runner.probe();
  assert.equal(cap.available,false);assert.match(cap.reason,/not found|not validated/);assert.equal(supervisor.list().length,0);
 }finally{db.close();}
});
