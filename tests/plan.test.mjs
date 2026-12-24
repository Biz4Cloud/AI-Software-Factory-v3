import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {Domain} from '../dist/domain/index.js';
import {ProjectConfigStore} from '../dist/project/config.js';
import {Scheduler} from '../dist/engine/scheduler.js';
import {PlanWorkflow} from '../dist/workflows/plan.js';

function setup(options={}){
 const db=new DatabaseSync(':memory:'),domain=new Domain(db),project=new ProjectConfigStore(db);
 project.configure({repositories:[{id:'repo',kind:'project',path:process.cwd(),baseline:options.noBaseline?undefined:'fixture',git:{autoPush:false}}],policy:{requireOwnerAcceptance:!!options.ownerAcceptance}});
 const scheduler=new Scheduler(domain,project),plan=new PlanWorkflow(domain,project,scheduler);
 return {db,domain,project,scheduler,plan,cmd:(action,args)=>plan.dispatch('plan.'+action,args)};
}
function task(id,dependencies=[],patch={}){
 return {id,title:id,description:'Deliver '+id,scope:{writes:[{repoId:'repo',path:id}]},deliverables:[id],acceptanceCriteria:[{id:'done',description:'Build result'}],executionMode:'DIRECT',primaryAgent:'development',dependencies,...patch};
}
test('structured draft imports in dependency order, validates edited profile and selected prerequisites before explicit start',()=>{
 const {db,domain,project,scheduler,cmd}=setup();
 try{
  const plan=cmd('import',{id:'p',title:'Plan',sourceRef:'docs/Plan.md@abc',tasks:[task('b',['a']),task('a'),task('c')]});
  assert.equal(plan.workflow.status,'DRAFT');assert.equal(plan.source.sourceRef,'docs/Plan.md@abc');
  assert.deepEqual(plan.tasks.map(t=>t.id),['a','c','b']);
  assert.throws(()=>cmd('start',{id:'p'}),/approved/i);
  assert.throws(()=>cmd('approve',{id:'p',taskIds:['b']}),/dependency/);
  assert.throws(()=>cmd('edit',{id:'p',taskId:'a',patch:{primaryAgent:'unknown-profile'}}),/Unknown profile/);
  assert.equal(domain.get('task','a').primaryAgent,'development');
  cmd('edit',{id:'p',taskId:'a',patch:{primaryAgent:'devops',description:'Owner edit'}});
  project.saveProfile('devops',{enabled:false});
  assert.throws(()=>cmd('approve',{id:'p',taskIds:['a','b']}),/disabled/i);
  project.saveProfile('devops',{enabled:true});
  cmd('approve',{id:'p',taskIds:['a','b']});
  assert.equal(domain.get('workflow','p').status,'APPROVED');assert.equal(scheduler.schedule().length,0);
  cmd('start',{id:'p'});const admitted=scheduler.schedule();assert.equal(admitted.length,1);assert.equal(admitted[0].taskId,'a');assert.equal(admitted[0].profileId,'devops');
  assert.equal(domain.get('task','c').approved,false);
  cmd('pause',{id:'p'});assert.equal(cmd('get',{id:'p'}).workflow.status,'PAUSED');
  assert.equal(cmd('progress',{id:'p'}).attempts.length,1);
 }finally{db.close();}
});
test('failed import rolls back prior writes; raw source is read-only planning context and explicit proposal apply preserves existing draft',()=>{
 const {db,domain,scheduler,plan,cmd}=setup();
 try{
  assert.throws(()=>cmd('import',{id:'bad',title:'Bad',sourceRef:'source',phases:[{id:'x',title:'X'}],tasks:[task('valid'),task('bad-task',['absent'])]}),/dependency cycle/);
  assert.equal(domain.list('workflow').length,0);assert.equal(domain.list('phase').length,0);assert.equal(domain.list('task').length,0);
  cmd('import',{id:'p',title:'Raw',sourceRef:'file.md',source:'Implement bounded feature'});
  const queued=cmd('prepare',{id:'p'});
  assert.equal(queued.kind,'planning');assert.equal(queued.status,'QUEUED');
  assert.equal(scheduler.intent(queued).context.source.source,'Implement bounded feature');
  assert.deepEqual(scheduler.intent(queued).writes,[]);
  assert.throws(()=>cmd('prepare',{id:'p'}),/Settle/);
  const [running]=scheduler.schedule();assert.equal(running.id,queued.id);
  // The dry run reports what apply would refuse and never changes the draft.
  for(const [patch,reason] of [[{executionMode:'parallel'},/executionMode must be one of/],[{requiredDelivery:'commit'},/requiredDelivery must be boolean/],[{primaryAgent:'nobody'},/Unknown profile/]])assert.throws(()=>plan.checkProposal('p',{tasks:[task('root',[],patch)]}),reason);
  plan.checkProposal('p',{tasks:[task('root')]});assert.equal(domain.list('task').length,0);
  const proposal=scheduler.report(running,'propose_work',{proposal:{tasks:[task('root')]},reason:'Proposed outline'});
  assert.throws(()=>cmd('apply',{id:'p',proposalId:proposal.id}),/Settle/);
  scheduler.settle(running.id,'SUCCEEDED');
  assert.equal(cmd('get',{id:'p'}).tasks.length,0);
  cmd('apply',{id:'p',proposalId:proposal.id});
  cmd('edit',{id:'p',taskId:'root',patch:{description:'Owner modified'}});
  assert.throws(()=>cmd('apply',{id:'p',proposalId:proposal.id}),/existing task/);
  assert.equal(domain.get('task','root').description,'Owner modified');
  assert.equal(cmd('get',{id:'p'}).workflow.status,'DRAFT');
 }finally{db.close();}
});
test('plan policy requires top-level owner acceptance and missing baseline blocks approval',()=>{
 const {db,domain,cmd}=setup({ownerAcceptance:true,noBaseline:true});
 try{
  cmd('import',{id:'p',title:'Policy',sourceRef:'source',tasks:[task('a',[],{humanAcceptance:false})]});
  assert.equal(domain.get('task','a').humanAcceptance,true);
  cmd('edit',{id:'p',taskId:'a',patch:{humanAcceptance:false}});
  assert.equal(domain.get('task','a').humanAcceptance,true);
  domain.execute('workflow.create',{id:'r',type:'REQUEST',title:'Request'});
  assert.deepEqual(cmd('list',{}).map(w=>w.id),['p']);
  assert.throws(()=>cmd('approve',{id:'p'}),/baseline/);
 }finally{db.close();}
});
