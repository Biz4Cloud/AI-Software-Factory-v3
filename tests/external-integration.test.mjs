import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {Domain} from '../dist/domain/index.js';
import {ProjectConfigStore} from '../dist/project/config.js';
import {Scheduler} from '../dist/engine/scheduler.js';
import {TaskMcp} from '../dist/mcp/task.js';
import {ExternalIntegration} from '../dist/engine/external.js';

test('external action derives attempt authority, yields only checkpointed jobs and resumes with provider state',async()=>{
 const db=new DatabaseSync(':memory:');
 const domain=new Domain(db),project=new ProjectConfigStore(db);
 const secret='fixture-consumer-secret';
 const key='FACTORY_EXTERNAL_INTEGRATION_SECRET';
 const old=process.env[key];process.env[key]=secret;
 try{
  project.configure({repositories:[{id:'repo',path:process.cwd(),kind:'project',baseline:'fixture-baseline',git:{autoPush:false}}],
   services:[{id:'dev-remote',name:'Development',environment:'development',endpoint:'tcp://127.0.0.1:1',credentials:[{mechanism:'environment',reference:key,configKey:'APP_TOKEN'}]},
    {id:'prod-remote',name:'Production',environment:'production',endpoint:'tcp://127.0.0.1:1',credentials:[{mechanism:'environment',reference:key,configKey:'PRODUCTION_TOKEN'}]}]});
  const scheduler=new Scheduler(domain,project,a=>a.taskId?external.waiting(a.taskId).find(x=>x.code!=='EXTERNAL_FAILED'):undefined,t=>external.waiting(t.id));
  const external=new ExternalIntegration(domain,project,scheduler);
  domain.execute('workflow.create',{id:'plan',type:'PLAN',title:'Plan'});
  for(const id of ['a','b'])domain.execute('task.create',{id,workflowId:'plan',title:id,description:id,scope:{writes:[{repoId:'repo',path:id}]},deliverables:[id],acceptanceCriteria:[{id:'ac',description:'Deliver'}],executionMode:'DIRECT',primaryAgent:'development'});
  domain.execute('workflow.approve',{id:'plan'});domain.execute('workflow.start',{id:'plan'});
  const [a,b]=scheduler.schedule();
  await assert.rejects(external.dispatch('external.configureObserver',{provider:'fixture',executable:process.execPath,args:['{operationRef}'],cwd:'/'}),/within/);
  // Local deterministic command contract fixture, not actual CI/provider acceptance.
  await external.dispatch('external.configureObserver',{provider:'fixture',executable:process.execPath,args:['-e','if(!process.env.APP_TOKEN||process.env.PRODUCTION_TOKEN)process.exit(1);console.log(JSON.stringify({operationRef:process.argv[1],status:"SUCCEEDED"}))','{operationRef}'],cwd:process.cwd()});
  const credentials=await external.credentials();
  assert.equal(credentials.values.APP_TOKEN,secret);
  assert.equal(credentials.values.PRODUCTION_TOKEN,undefined);
  assert(!JSON.stringify(await external.dispatch('service.diagnostics',{})).includes(secret));
  assert.equal((await external.dispatch('service.connectivity',{serviceId:'prod-remote'})).status,'BLOCKED');
  await assert.rejects(external.dispatch('external.authorizeProduction',{workflowId:'other',taskId:'a',provider:'fixture',target:'prod-remote',reason:'No actual workflow'}));
  const input={provider:'fixture',target:'dev-remote',submissionKey:'one'};
  assert.throws(()=>external.agentAction(a,'external_begin',{...input,taskId:b.taskId}),/Unknown field/);
  assert.throws(()=>external.agentAction(a,'external_begin',{...input,environment:'production',target:'prod-remote'}),/Production authorization ID/);
  const {job,created}=external.agentAction(a,'external_begin',input);
  assert(created);assert.equal(job.attemptId,a.id);assert(!('observer' in job));
  assert.equal(external.agentAction(b,'external_list',{}).length,0);
  assert.throws(()=>external.agentAction(b,'external_attach_reference',{id:job.id,operationRef:'other-ref'}),/different attempt/);
  external.agentAction(a,'external_attach_reference',{id:job.id,operationRef:'actual-ref'});
  assert.equal(external.shouldYield(a),false);
  scheduler.report(a,'report_continuation',{completed:'Submitted',outstanding:'Await known external operation',reason:'External wait'});
  assert(external.shouldYield(a));
  assert(external.checkpointed(a));
  assert.equal(external.waiting(a.taskId)[0].code,'EXTERNAL_WAIT');
  scheduler.settle(a.id,'CANCELLED','External operation wait');
  external.settleAttempt(a.id);
  assert(scheduler.taskWaiting(domain.get('task',a.taskId)).reasons.some(r=>r.code==='EXTERNAL_WAIT'));
  scheduler.queue({workflowId:'plan',taskId:a.taskId,profileId:'development',kind:'implementation'});assert.equal(scheduler.taskWaiting(domain.get('task',a.taskId)).reasons.filter(r=>r.code==='EXTERNAL_WAIT').length,1);
  scheduler.dispatch('scheduler.cancelQueued',{id:domain.list('attempt',{taskId:a.taskId}).at(-1).id,reason:'External operation wait'});
  assert.throws(()=>external.agentAction(a,'external_begin',input),/Active task attempt/);
  const restored=new ExternalIntegration(domain,project,scheduler);
  restored.reconcile();
  assert.equal((await restored.observeDue())[0].status,'SUCCEEDED');
  assert.equal(restored.waiting(a.taskId).length,0);
  assert(external.checkpointed(a));
  assert(scheduler.schedule().some(x=>x.taskId===a.taskId&&x.id!==a.id));
  assert.equal(restored.continuation(a.taskId)[0].operationRef,'actual-ref');
  assert(!JSON.stringify(await restored.dispatch('external.list',{})).includes(secret));
 }finally{
  if(old===undefined)delete process.env[key];else process.env[key]=old;
  db.close();
 }
});

test('the owner tries and removes a status command, and allows one production release that the agent finds by itself',async()=>{
 const db=new DatabaseSync(':memory:');try{
  const domain=new Domain(db),project=new ProjectConfigStore(db),scheduler=new Scheduler(domain,project),external=new ExternalIntegration(domain,project,scheduler),call=(c,i={})=>external.dispatch('external.'+c,i);
  project.configure({repositories:[{id:'repo',path:process.cwd(),kind:'project',baseline:'b',git:{autoPush:false}}]});
  for(const id of ['a','b'])if(id==='a')domain.execute('workflow.create',{id:'plan',type:'PLAN',title:'Plan'});
  for(const id of ['a','b'])domain.execute('task.create',{id,workflowId:'plan',title:id,description:id,scope:{writes:[]},deliverables:[id],acceptanceCriteria:[{id:'ac',description:'x'}],executionMode:'DIRECT',primaryAgent:'development'});
  domain.execute('workflow.approve',{id:'plan'});domain.execute('workflow.start',{id:'plan'});const [a,b]=scheduler.schedule();
  const command=(provider,code,o={})=>call('configureObserver',{provider,executable:process.execPath,args:['-e',code,'{operationRef}','{target}'],cwd:process.cwd(),...o}),reply='console.log(JSON.stringify({operationRef:process.argv[1],status:process.argv[2]||"RUNNING"}))';
  await command('ci',reply);await command('odd','console.log("fine secret-output")');await command('bad','process.exit(3)');await command('slow','setInterval(()=>{},1000)',{timeoutMs:600});await call('configureObserver',{provider:'none',executable:'no-such-program-x',args:['{operationRef}'],cwd:process.cwd()});
  const tried=async(provider,o={})=>call('testObserver',{provider,operationRef:'run-1',...o});
  const [ci,to,odd,bad,slow,none]=await Promise.all([tried('ci'),tried('ci',{target:'SUCCEEDED'}),tried('odd'),tried('bad'),tried('slow'),tried('none')]);
  assert.deepEqual(ci,{provider:'ci',ok:true,status:'RUNNING'});assert.equal(to.status,'SUCCEEDED');
  assert.match(odd.reason,/expected JSON/);assert.doesNotMatch(odd.reason,/secret/);assert.match(bad.reason,/exit code 3/);assert.match(slow.reason,/did not answer within 0\.6/);assert.match(none.reason,/not found/);
  assert.equal(external.jobs.list().length,0);await assert.rejects(tried('zz'),/Unknown provider/);
  await call('removeObserver',{provider:'odd'});await assert.rejects(call('removeObserver',{provider:'odd'}),/Unknown provider/);

  const allow=()=>call('authorizeProduction',{workflowId:'plan',taskId:'a',provider:'ci',target:'shop',reason:'Release 1'}),read=x=>new TaskMcp(scheduler,external).call(x,'read_work',{}).productionReleases;
  const first=await allow();await assert.rejects(allow(),/already allowed/);await call('revokeProduction',{id:first.id});
  const begin=id=>external.agentAction(a,'external_begin',{provider:'ci',target:'shop',environment:'production',submissionKey:'k',productionAuthorizationId:id});
  assert.throws(()=>begin(first.id),/explicit authorization/);assert.deepEqual(read(a),[]);
  await allow();const [seen]=read(a);assert.equal(seen.target,'shop');assert.deepEqual(read(b),[]);
  const {job}=begin(seen.productionAuthorizationId);assert.equal(job.environment,'production');assert.deepEqual(read(a),[]);
  assert.equal((await call('authorizations',{taskId:'a'}))[0].jobId,job.id);await assert.rejects(call('revokeProduction',{id:seen.productionAuthorizationId}),/already been used/);
 }finally{db.close();}
});
