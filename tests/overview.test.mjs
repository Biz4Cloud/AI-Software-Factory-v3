import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createServer} from 'node:http';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import {Domain} from '../dist/domain/index.js';
import {ProjectConfigStore} from '../dist/project/config.js';
import {Scheduler} from '../dist/engine/scheduler.js';
import {TaskMcp} from '../dist/mcp/task.js';
import {overview} from '../dist/engine/overview.js';

test('one overview read agrees with the separate lists, including a decision asked over MCP',async()=>{
 const db=new DatabaseSync(':memory:'),d=new Domain(db),p=new ProjectConfigStore(db);
 p.configure({name:'Demo',repositories:[{id:'repo',path:process.cwd(),kind:'project',baseline:'fixture-baseline',git:{autoPush:false}}],execution:{capacity:3}});
 const s=new Scheduler(d,p),sources={session:id=>({model:'used-model',lastActivityAt:'2026-01-01T00:00:00.000Z'}),commits:id=>[{repoId:'repo',commit:'c0'}]};
 const read=()=>overview(d,p,s,sources);
 assert.equal(read().workflow,null);assert.deepEqual(read().tasks,[]);assert.deepEqual(read().slots,{used:0,capacity:3});
 d.execute('workflow.create',{id:'plan',type:'PLAN',title:'Plan'});
 const task=(id,dependencies=[])=>d.execute('task.create',{id,workflowId:'plan',title:'Title '+id,description:id,scope:{writes:[{repoId:'repo',path:id}]},deliverables:[id],acceptanceCriteria:[{id:'a',description:'Deliver'}],executionMode:'DIRECT',primaryAgent:'development',dependencies});
 task('a');task('b',['a']);task('c');
 d.execute('workflow.approve',{id:'plan',taskIds:['a','b']});d.execute('workflow.start',{id:'plan'});
 const [a]=s.schedule();s.report(a,'report_progress',{message:'First'});s.report(a,'report_progress',{message:'Writing tests'});
 const mcp=new TaskMcp(s),token=mcp.issueCredential(a.id,60_000),server=createServer((req,res)=>void mcp.handle(req,res));
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const client=new Client({name:'overview-test',version:'1.0.0'});
 try{
  await client.connect(new StreamableHTTPClientTransport(new URL('http://127.0.0.1:'+server.address().port+'/mcp'),{requestInit:{headers:{authorization:'Bearer '+token}}}));
  const ask=args=>client.callTool({name:'request_decision',arguments:{question:'Which?',options:[{label:'A',description:'Fast'},'B'],...args}});
  const refused=await ask({recommendedOption:'No code until answered'});assert(refused.isError);assert.match(refused.content[0].text,/exactly one of the option labels: A \| B/);
  assert.equal(d.execute('decision.list').length,0);
  assert(!(await ask({recommendedOption:'A',recommendation:'Simple'})).isError);
  const o=read();
  assert.equal(o.project.name,'Demo');assert.deepEqual(o.slots,{used:1,capacity:3});assert.equal(o.hostSessions,0);
  assert.equal(o.workflow.status,'ACTIVE');assert.deepEqual(o.workflow.progress,{completed:0,total:2});
  const status=s.dispatch('scheduler.status').tasks;
  for(const t of o.tasks){const x=status.find(y=>y.id===t.id);assert.equal(t.state,x.state);assert.deepEqual(t.reasons,x.reasons);}
  assert(o.tasks.find(t=>t.id==='a').reasons.some(r=>r.code==='OWNER_DECISION'));
  assert(o.tasks.find(t=>t.id==='b').reasons.some(r=>r.code==='DEPENDENCY'));
  assert.equal(o.tasks.find(t=>t.id==='c').approved,false);assert.deepEqual(o.tasks.find(t=>t.id==='a').commits,[]);
  assert.equal(o.decisions.length,1);assert.equal(o.decisions[0].taskTitle,'Title a');assert.equal(o.decisions[0].recommendedOption,'A');
  assert.equal(o.running.length,1);assert.equal(o.running[0].lastMessage,'Writing tests');assert.equal(o.running[0].model,'used-model');assert.equal(o.running[0].taskTitle,'Title a');
  // No prompts or effective session input in a payload that is read all the time.
  assert(!JSON.stringify(o).includes('systemPrompt'));
  d.execute('decision.answer',{id:o.decisions[0].id,answer:'A'});assert.equal(read().decisions.length,0);
 }finally{await client.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));db.close();}
});

test('the running engine serves the overview and submitted changes through the CLI',async()=>{
 const home=await mkdtemp(join(tmpdir(),'factory-overview-')),cli=fileURLToPath(new URL('../dist/cli/main.js',import.meta.url));
 const run=async(...args)=>{try{return JSON.parse((await promisify(execFile)(process.execPath,[cli,...args,'--data-home',home])).stdout);}catch(e){e.message+=' '+e.stdout+' '+await readFile(join(home,'runtime.log'),'utf8').catch(()=>'');throw e;}};
 try{
  const started=await run('runtime','start');
  const o=(await run('overview','get')).data;
  assert.equal(o.runtime.state,'RUNNING');assert.equal(o.runtime.pid,started.pid);assert.equal(o.workflow,null);assert('claude' in o.readiness&&'worker' in o.readiness);
  const plan=(await run('command','plan.import','--json',JSON.stringify({title:'P',sourceRef:'test',tasks:[{id:'t',title:'T',description:'T',scope:{writes:[]},deliverables:['x'],acceptanceCriteria:[{id:'a',description:'x'}],executionMode:'DIRECT',primaryAgent:'development'}]}))).data;
  const next=(await run('overview','get')).data;assert.equal(next.workflow.id,plan.workflow.id);assert.equal(next.tasks[0].id,'t');
  const changes=(await run('delivery','changes','--json','{"taskId":"t"}')).data;assert.equal(changes.available,false);assert.match(changes.reason,/Nothing has been submitted/);
  await assert.rejects(run('delivery','changes','--json','{}'),e=>/taskId is required/.test(e.stdout));
  await assert.rejects(run('delivery','changes','--json','{"taskId":"t","path":"x"}'),e=>/both repoId and path/.test(e.stdout));
 }finally{await run('runtime','stop').catch(()=>{});await rm(home,{recursive:true,force:true,maxRetries:5,retryDelay:100});}
});
