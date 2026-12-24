import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {Domain} from '../dist/domain/index.js';
import {ProjectConfigStore} from '../dist/project/config.js';
import {Scheduler} from '../dist/engine/scheduler.js';
import {WorkRequests} from '../dist/workflows/request.js';

function setup(policy={}){
 const db=new DatabaseSync(':memory:'),domain=new Domain(db),project=new ProjectConfigStore(db);
 project.configure({repositories:[{id:'repo',kind:'project',path:process.cwd(),baseline:'fixture-baseline',git:{autoPush:false}}],policy});
 const scheduler=new Scheduler(domain,project),requests=new WorkRequests(domain,scheduler);
 const command=(command,args)=>requests.execute('request.'+command,args);
 const create=(id='r')=>command('create',{id,title:'Slow query',description:'Investigate recipe query, no write authority'});
 const task=(id='change')=>({id,title:'Improve query',description:'Keep existing indexes; revise projection',scope:{writes:[{repoId:'repo',path:'src/query.ts'}]},deliverables:['Updated query'],acceptanceCriteria:[{id:'a',description:'Bounded query result and measurements'}],executionMode:'DIRECT',primaryAgent:'development'});
 const proposal=(tasks=[task()])=>({solution:'Revise projection',expectedOutcome:'Faster query',constraints:['No index changes'],rejectedAlternatives:['Add index'],tasks});
 return {db,domain,scheduler,requests,command,create,task,proposal};
}

test('investigation reports and redirected options persist; selected current proposal alone creates approved tasks',()=>{
 const {db,domain,scheduler,requests,command,create,task,proposal}=setup();
 try{
  create();command('start',{id:'r'});const [a]=scheduler.schedule();
  assert.equal(a.kind,'investigation');assert.equal(a.taskId,undefined);assert.deepEqual(scheduler.intent(a).writes,[]);
  scheduler.report(a,'report_progress',{message:'Observed large result projection',evidence:{observed:['projection size'],hypotheses:['query shape']}});
  assert.throws(()=>requests.checkProposal('r',proposal([{...task(),humanAcceptance:'no'}])),/humanAcceptance must be boolean/);
  requests.checkProposal('r',proposal());assert.equal(domain.list('task').length,0);
  const old=scheduler.report(a,'propose_work',{proposal:proposal(),reason:'Initial proposal'});
  command('discuss',{id:'r',content:'Do not add index; examine projection',rejectedAlternatives:['Add index']});
  assert.equal(domain.list('task').length,0);assert.throws(()=>command('authorize',{id:'r',proposalId:old.id}),/Settle/);
  scheduler.settle(a.id,'SUCCEEDED');requests.advance();const [b]=scheduler.schedule();assert.equal(b.kind,'investigation');assert.notEqual(b.id,a.id);
  assert.equal(domain.list('task').length,0);assert.match(JSON.stringify(scheduler.intent(b).context),/Do not add index/);
  assert.match(JSON.stringify(scheduler.intent(b).context),/Observed large result projection/);
  const latest=scheduler.report(b,'propose_work',{proposal:proposal(),reason:'Owner-directed change'});scheduler.settle(b.id,'SUCCEEDED');
  const restored=new WorkRequests(domain,scheduler).get('r');assert.equal(restored.proposals.find(p=>p.id===old.id).authorizable,false);assert.equal(restored.proposals.find(p=>p.id===latest.id).authorizable,true);
  assert.throws(()=>command('authorize',{id:'r',proposalId:old.id}),/stale/);
  const result=command('authorize',{id:'r',proposalId:latest.id});assert.equal(result.tasks.length,1);assert.equal(result.tasks[0].approved,true);assert.equal(result.tasks[0].requiresReview,true);assert.equal(result.tasks[0].requiredDelivery,true);
  assert.deepEqual(result.conversation.at(-1).evidence.proposal.rejectedAlternatives,['Add index']);
  assert.equal(scheduler.schedule()[0].kind,'implementation');
 }finally{db.close();}
});

test('direct authorized fix is atomic and waits for active plan settlement; findings-only closure needs no task',()=>{
 const {db,domain,scheduler,command,create,task,proposal}=setup();
 try{
  domain.execute('workflow.create',{id:'plan',type:'PLAN',title:'Plan'});
  domain.execute('task.create',{...task('plan-task'),workflowId:'plan'});domain.execute('workflow.approve',{id:'plan'});domain.execute('workflow.start',{id:'plan'});
  const [running]=scheduler.schedule();
  create();assert.throws(()=>command('start',{id:'r'}),/Pause and settle/);
  assert.throws(()=>command('authorize',{id:'r',proposal:proposal()}),/Pause and settle/);assert.equal(command('get',{id:'r'}).tasks.length,0);
  domain.execute('workflow.pause',{id:'plan'});assert.throws(()=>command('start',{id:'r'}),/still has active attempts/);
  scheduler.settle(running.id,'CANCELLED','Fixture settled');
  assert.throws(()=>command('authorize',{id:'r',proposal:proposal([task(),{...task('bad'),acceptanceCriteria:[]}])}),/acceptanceCriteria/);
  assert.equal(command('get',{id:'r'}).tasks.length,0);assert.equal(command('get',{id:'r'}).conversation.length,1);
  const result=command('authorize',{id:'r',proposal:proposal()});assert.equal(result.workflow.status,'ACTIVE');assert.equal(result.attempts.length,0);assert.equal(result.tasks.length,1);
  assert.equal(scheduler.schedule()[0].kind,'implementation');
  domain.execute('workflow.pause',{id:'r'});const attempt=domain.list('attempt',{workflowId:'r'})[0];scheduler.settle(attempt.id,'CANCELLED','Fixture settled');
  create('findings');command('start',{id:'findings'});const investigation=scheduler.schedule().find(a=>a.workflowId==='findings');assert(investigation);scheduler.settle(investigation.id,'SUCCEEDED');
  const closed=command('close',{id:'findings',findings:'No code correction recommended'});assert.equal(closed.workflow.status,'COMPLETED');assert.equal(closed.tasks.length,0);
 }finally{db.close();}
});


test('request authorization honors owner-acceptance and host/profile prerequisites; deferred activation is explicit',()=>{
 const {db,scheduler,command,create,task,proposal}=setup({requireOwnerAcceptance:true});
 try{
  create();command('start',{id:'r'});const [attempt]=scheduler.schedule();scheduler.settle(attempt.id,'SUCCEEDED');
  assert.throws(()=>command('authorize',{id:'r',proposal:proposal(),start:false}),/Pause/);
  scheduler.project.saveProfile('development',{executionContext:'host'});
  assert.throws(()=>command('authorize',{id:'r',proposal:proposal([task()])}),/host-native/);
  scheduler.project.saveProfile('development',{executionContext:'container'});
  scheduler.project.saveProfile('code-review',{enabled:false});
  assert.throws(()=>command('authorize',{id:'r',proposal:proposal()}),/Code Review/);
  scheduler.project.saveProfile('code-review',{enabled:true});
  const result=command('authorize',{id:'r',proposal:proposal()});assert.equal(result.tasks[0].humanAcceptance,true);
 }finally{db.close();}
});
