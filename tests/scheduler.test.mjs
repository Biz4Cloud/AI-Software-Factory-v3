import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createServer} from 'node:http';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import {Domain} from '../dist/domain/index.js';
import {ProjectConfigStore} from '../dist/project/config.js';
import {Scheduler} from '../dist/engine/scheduler.js';
import {TaskMcp} from '../dist/mcp/task.js';

function setup(capacity=3){
 const db=new DatabaseSync(':memory:');
 const d=new Domain(db),p=new ProjectConfigStore(db);
 p.configure({repositories:[{id:'repo',path:process.cwd(),kind:'project',baseline:'fixture-baseline',git:{autoPush:false}}],execution:{capacity}});
 const s=new Scheduler(d,p);
 d.execute('workflow.create',{id:'plan',type:'PLAN',title:'Plan'});
 const task=(id,path,dependencies=[])=>d.execute('task.create',{id,workflowId:'plan',title:id,description:id,scope:{writes:[{repoId:'repo',path}]},deliverables:[id],acceptanceCriteria:[{id:'a',description:'Deliver'}],executionMode:'DIRECT',primaryAgent:'development',dependencies});
 return {db,d,p,s,task,activate:()=>{d.execute('workflow.approve',{id:'plan'});d.execute('workflow.start',{id:'plan'});}};
}
test('scheduler admits independent tasks, surfaces overlap and dependencies, transfers safe settled writes to helper',()=>{
 const {db,d,s,task,activate}=setup();
 try{
  task('a','Backend');task('b','Backend/Shared');task('c','Frontend');task('d','Other',['a']);activate();
  const started=s.schedule();assert.deepEqual(started.map(a=>a.taskId),['a','c']);
  const waiting=s.dispatch('scheduler.status');assert(waiting.tasks.find(t=>t.id==='d').reasons.some(r=>r.code==='DEPENDENCY'));
  assert(waiting.attempts.some(a=>a.reasons.some(r=>r.code==='RESOURCE_CONFLICT')));
  const a=started[0];
  const help=s.requestAssistance(a,{profileId:'devops',desiredResult:'Fix build',writes:[{repoId:'repo',path:'Backend/Shared/x'}]});
  assert(s.waiting(help).some(x=>x.code==='RESOURCE_CONFLICT'));
  assert.throws(()=>s.requestAssistance(a,{profileId:'devops',desiredResult:'Outside scope',writes:[{repoId:'repo',path:'Elsewhere'}]}),/scope/);
  // Settle prior real-writer identity before handing its writes to a helper.
  // These are deterministic domain fixtures, no launched provider.
  s.settle(a.id,'CANCELLED','Yielded for specialist');
  const next=s.admit();assert.deepEqual(next.map(x=>x.id),[help.id]);
  assert.equal(d.get('attempt',help.id).status,'RUNNING');
  const issue=s.issue(d.get('attempt',help.id),{category:'ambiguity',description:'Need semantic resolution'});
  assert.equal(s.issue(d.get('attempt',help.id),{category:'ambiguity',description:'Need semantic resolution'}).id,issue.id);
  const coord=s.schedule().find(x=>x.kind==='coordination');assert(coord);
  s.settle(coord.id,'SUCCEEDED');assert.equal(s.issues()[0].status,'BLOCKED');
  assert.equal(s.schedule().filter(x=>x.kind==='coordination').length,0);
  assert.equal(new Scheduler(d,s.project).issues()[0].status,'BLOCKED');
 }finally{db.close();}
});
test('actual SDK client calls localhost Task MCP and records scoped progress; expired identity refused',async()=>{
 const {db,d,s,task,activate}=setup();
 task('a','src');activate();
 const [a]=s.schedule();
 const mcp=new TaskMcp(s);const token=mcp.issueCredential(a.id,60_000);
 const server=createServer((req,res)=>void mcp.handle(req,res));
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const url=new URL('http://127.0.0.1:'+server.address().port+'/mcp');
 const client=new Client({name:'task-protocol-test',version:'1.0.0'});
 try{
  await client.connect(new StreamableHTTPClientTransport(url,{requestInit:{headers:{authorization:'Bearer '+token}}}));
  const list=await client.listTools();assert(list.tools.some(t=>t.name==='read_work'));assert(!list.tools.some(t=>t.name==='submit_review'));
  const context=await client.callTool({name:'read_work',arguments:{}});assert.equal(JSON.parse(context.content[0].text).task.id,'a');
  const result=await client.callTool({name:'report_progress',arguments:{message:'Recorded focused evidence'}});
  assert(!result.isError);assert.equal(s.reports(a.id)[0].content.message,'Recorded focused evidence');
  const denied=await client.callTool({name:'task.accept',arguments:{id:'a'}});assert(denied.isError);
  assert.equal(d.get('task','a').status,'IN_PROGRESS');
  s.settle(a.id,'CANCELLED','fixture settled');
  const response=await fetch(url,{method:'POST',headers:{authorization:'Bearer '+token},body:'{}'});
  assert.equal(response.status,401);
 }finally{await client.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));db.close();}
});
