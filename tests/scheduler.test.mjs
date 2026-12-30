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
  const badCheck=await client.callTool({name:'submit_candidate',arguments:{outcome:'Done',checks:[{command:'npm test',result:'FAIL'}]}});
  assert(badCheck.isError);assert.match(badCheck.content[0].text,/criterionId/);
  assert(!s.reports(a.id).some(r=>r.action==='submit'));
  assert.equal(d.get('task','a').status,'IN_PROGRESS');
  s.settle(a.id,'CANCELLED','fixture settled');
  const response=await fetch(url,{method:'POST',headers:{authorization:'Bearer '+token},body:'{}'});
  assert.equal(response.status,401);
 }finally{await client.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));db.close();}
});

test('targeted failed-helper retry preserves requester and scope, then resumes a yielded primary after the replacement succeeds',()=>{
 const {db,d,s,task,activate}=setup(1);
 try{
  task('a','src');activate();
  const [primary]=s.schedule();
  const previous=s.requestAssistance(primary,{profileId:'devops',desiredResult:'Fix build',writes:[{repoId:'repo',path:'src/build'}]});
  s.report(primary,'report_continuation',{completed:'Prepared build',outstanding:'Need specialist',reason:'Yield'});
  s.settle(primary.id,'CANCELLED','Yielded for specialist');s.admit();
  s.report(d.get('attempt',previous.id),'report_progress',{message:'Build failure diagnosed'});
  s.settle(previous.id,'FAILED','Tool unavailable');
  assert.equal(s.schedule().length,0);
  const retry=s.dispatch('scheduler.retryAttempt',{id:previous.id,reason:'Tool restored'});
  assert.equal(retry.requesterAttemptId,primary.id);assert.equal(retry.details.continuationOf,previous.id);assert.equal(retry.details.retryOf,previous.id);
  assert.deepEqual(s.intent(retry).writes,s.intent(previous).writes);
  assert.equal(s.intent(retry).continuation.prior[0].content.message,'Build failure diagnosed');
  assert.throws(()=>s.dispatch('scheduler.retryAttempt',{id:previous.id,reason:'Duplicate'}),/already/);
  assert.deepEqual(s.admit().map(a=>a.id),[retry.id]);
  s.report(d.get('attempt',retry.id),'report_assistance_result',{result:'Build fixed'});
  s.settle(retry.id,'SUCCEEDED');
  assert.throws(()=>s.dispatch('scheduler.retryAttempt',{id:previous.id,reason:'Old attempt'}),/already/);
  const [resumed]=s.schedule();
  assert.equal(resumed.kind,'implementation');assert.equal(resumed.details.resumeAttemptId,primary.id);
  assert.equal(s.intent(resumed).continuation.assistance[0].content.result,'Build fixed');
 }finally{db.close();}
});
test('the run that corrects a result is told why it was sent back',()=>{
 const {db,d,s,task,activate}=setup();
 try{
  task('a','src');activate();
  const [work]=s.schedule();assert.equal(s.intent(work).context,undefined);
  s.report(work,'submit',{outcome:'Done',checks:[{criterionId:'a',result:'PASS'}]});s.settle(work.id,'SUCCEEDED');
  let submissionId=d.get('task','a').submissionId;d.execute('task.candidate',{id:'a',submissionId,candidateDigest:'digest-1'});
  const [review]=s.schedule();assert.equal(review.kind,'verification');
  s.report(review,'review',{submissionId,result:'FAIL',candidateDigest:'digest-1',findings:[{path:'src/cart.js',issue:'Not rounded to cents'}]});s.settle(review.id,'SUCCEEDED');
  const [fix]=s.schedule();assert.equal(fix.kind,'implementation');
  const {correction}=s.intent(fix).context;
  assert.equal(correction.submissionId,submissionId);assert.match(JSON.stringify(correction.findings),/Not rounded to cents/);assert.match(correction.instruction,/sent back/);
  // A retry of the correction still knows it, and the owner's own reason arrives the same way.
  s.settle(fix.id,'FAILED','Provider failed');
  const again=s.dispatch('scheduler.retryAttempt',{id:fix.id,reason:'Try again'});
  assert.match(JSON.stringify(s.intent(again).continuation),/Not rounded to cents/);
  s.admit();s.report(d.get('attempt',again.id),'submit',{outcome:'Rounded',checks:[{criterionId:'a',result:'PASS'}]});s.settle(again.id,'SUCCEEDED');
  submissionId=d.get('task','a').submissionId;d.execute('task.candidate',{id:'a',submissionId,candidateDigest:'digest-2'});
  d.execute('task.reopen',{id:'a',reason:'Use euro cents'});
  const next=s.schedule().find(a=>a.kind==='implementation').id,own=s.intent(d.get('attempt',next)).context.correction;
  assert.equal(own.reason,'Use euro cents');assert.deepEqual(own.findings,[]);
 }finally{db.close();}
});
test('a review that cannot approve the captured candidate is refused at call time, and a verification without a result is visible',async()=>{
 const {db,d,s,task,activate}=setup();
 task('a','src');activate();
 const [work]=s.schedule();s.report(work,'submit',{outcome:'Done',checks:[{criterionId:'a',result:'PASS'}]});s.settle(work.id,'SUCCEEDED');
 const submissionId=d.get('task','a').submissionId;d.execute('task.candidate',{id:'a',submissionId,candidateDigest:'digest-1',changes:{repositories:[{repoId:'repo',outside:['shared.props']}]}});
 const [review]=s.schedule();assert.equal(review.kind,'verification');
 const mcp=new TaskMcp(s),token=mcp.issueCredential(review.id,60_000),server=createServer((req,res)=>void mcp.handle(req,res));
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const client=new Client({name:'review-test',version:'1.0.0'}),call=async(name,args)=>{const r=await client.callTool({name,arguments:args});return r.isError?r.content[0].text:'';};
 try{
  await client.connect(new StreamableHTTPClientTransport(new URL('http://127.0.0.1:'+server.address().port+'/mcp'),{requestInit:{headers:{authorization:'Bearer '+token}}}));
  const good={submissionId,result:'PASS',candidateDigest:'digest-1',commitMessage:'Deliver a'};
  assert.match(await call('submit_review',{...good,candidateDigest:undefined}),/candidateDigest/);
  assert.match(await call('submit_review',{...good,commitMessage:undefined}),/commitMessage/);
  assert.match(await call('submit_review',{...good,submissionId:'old'}),/current submission/);
  assert.match(await call('submit_check',{submissionId,criterionId:'zz',result:'PASS'}),/Unknown criterionId/);
  assert(!s.reports(review.id).some(r=>['review','check'].includes(r.action)));
  assert.match(await call('submit_review',good),/outside the planned scope.*shared\.props/);
  assert.equal(await call('submit_review',{...good,findings:'shared.props: central package version, needed'}),'');
  assert.notEqual(s.taskWaiting(d.get('task','a')).state,'BLOCKED');
  // The session ends without a usable review.
  db.prepare("DELETE FROM scheduler_reports WHERE id=?").run(s.reports(review.id).find(r=>r.action==='review').id);
  s.settle(review.id,'SUCCEEDED');
  const waiting=s.taskWaiting(d.get('task','a'));assert.equal(waiting.state,'BLOCKED');assert(waiting.reasons.some(r=>r.code==='VERIFICATION_INCOMPLETE'));
 }finally{await client.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));db.close();}
});
