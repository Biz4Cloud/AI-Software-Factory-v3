import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {ProcessSupervisor} from '../dist/runtime/process.js';
import {modelVerdict,ClaudeHostRunner} from '../dist/agents/session.js';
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
  const check=await runner.checkModel('sonnet');assert.equal(check.status,'unknown');assert.match(check.detail,/not found/);
  await assert.rejects(runner.checkModel('--version'),/Model/);
  assert.equal(cap.available,false);assert.match(cap.reason,/not found/);assert.equal(supervisor.list().length,0);
 }finally{db.close();}
});
test('only a not-found answer from Claude counts against a model name',()=>{
 const say=o=>JSON.stringify({type:'result',...o});
 assert.deepEqual(modelVerdict('haiku',say({is_error:false,modelUsage:{'full-name':{}}})),{model:'haiku',status:'available',resolved:'full-name'});
 assert.equal(modelVerdict('sonet',say({is_error:true,api_error_status:404,result:'No such model'}),{code:1}).status,'unavailable');
 const limit=modelVerdict('opus',say({is_error:true,api_error_status:429,result:'Usage limit'}),{code:1});assert.equal(limit.status,'unknown');assert.equal(limit.detail,'Usage limit');
 assert.match(modelVerdict('opus','',{killed:true}).detail,/in time/);assert.equal(modelVerdict('opus','not json').status,'unknown');
});
test('ps output of a POSIX host is parsed into pid, group, start and state',()=>{
 const rows=parsePs('  101    101 Thu Dec 24 04:00:01 2026 Ss\n  102    101 Thu Dec 24 04:00:02 2026 S+\n');
 assert.deepEqual(rows.map(r=>[r.pid,r.group,r.state]),[[101,101,'Ss'],[102,101,'S+']]);
 assert.equal(rows[0].start,'Thu Dec 24 04:00:01 2026');
});
test('a failed process-control check is retried, not kept',{skip:process.platform==='win32'?false:'Windows inspection only'},async()=>{
 const fresh=await import('../dist/runtime/process-control.js?retry');
 const key=Object.keys(process.env).find(k=>k.toUpperCase()==='SYSTEMROOT'),root=process.env[key];
 try{process.env[key]='C:\\factory-missing';assert.equal((await fresh.processControlCapability()).available,false);}finally{process.env[key]=root;}
 assert.equal((await fresh.processControlCapability()).available,true);
});
test('a contained session passes input, arguments and exit code, and leaves no background process',{skip},async()=>{
 const db=new DatabaseSync(':memory:'),supervisor=new ProcessSupervisor(db),args=['a b','q"x','tail\\\\','','{"k":"ş"}'];
 try{
  // The middle process exits at once, so the background process loses its parent link. A detached POSIX process would leave the group by design.
  const middle="const c=require('node:child_process').spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:'ignore',detached:process.platform==='win32'});c.unref();console.log(c.pid)";
  const code="const input=require('node:fs').readFileSync(0,'utf8');const pid=require('node:child_process').execFileSync(process.execPath,['-e',"+JSON.stringify(middle)+"],{encoding:'utf8'}).trim();console.log(JSON.stringify({input,pid:Number(pid),args:process.argv.slice(1),leaked:Object.keys(process.env).filter(k=>k.startsWith('FACTORY_JOB'))}));setTimeout(()=>process.exit(3),500)";
  let seen;
  const child=await supervisor.launch({contain:true,attemptId:'contained',executable:process.execPath,args:['-e',code,'--',...args],cwd:process.cwd(),deadlineMs:20000,input:'girdi ş',onLine:(s,l)=>{if(s==='stdout')seen=JSON.parse(l);}});
  const result=await child.completion;
  assert.equal(result.settled,true);assert.equal(result.code,3);
  assert.equal(seen.input,'girdi ş');assert.deepEqual(seen.args,args);assert.deepEqual(seen.leaked,[]);
  assert(seen.pid>0);assert.equal(await control.identity(seen.pid),undefined);
 }finally{db.close();}
});

test('a secret is redacted in its JSON form too, and a short one cannot hide the result event',{skip},async()=>{
 const db=new DatabaseSync(':memory:'),supervisor=new ProcessSupervisor(db),secret='pa"ss\\word';
 try{
  let result;
  const code='const s=process.env.S;console.log(JSON.stringify({type:"result",code:1234,text:s,nested:JSON.stringify({s})}))';
  const child=await supervisor.launch({attemptId:'json',executable:process.execPath,args:['-e',code],env:{...process.env,S:secret},cwd:process.cwd(),deadlineMs:5000,redact:[secret,'12'],onLine:(s,l)=>{result=JSON.parse(l);}});
  await child.completion;
  assert.equal(result.type,'result');assert.equal(result.code,1234);
  const line=supervisor.logs('json')[0].line;assert.equal(line,'{"type":"result","code":[REDACTED]34,"text":"[REDACTED]","nested":"{\\"s\\":\\"[REDACTED]\\"}"}');
 }finally{db.close();}
});
