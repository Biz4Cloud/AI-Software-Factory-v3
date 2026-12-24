import { realpathSync, statSync } from 'node:fs';
import { isAbsolute, relative, sep } from 'node:path';
import type { Attempt, Domain, Task, Workflow } from '../domain/index.js';
import type { ProjectConfigStore } from '../project/config.js';
import { PreparedServices, type ServiceEnvironmentResult, type ServiceEnvironment } from '../project/services.js';
import { ExternalJobStore, type ExternalJob } from '../runtime/external-jobs.js';
import type { Scheduler } from './scheduler.js';

type Obj=Record<string,unknown>;
type WaitReason={code:'EXTERNAL_WAIT'|'EXTERNAL_UNKNOWN'|'EXTERNAL_FAILED';detail:string};
const obj=(p:unknown):Obj=>{if(!p||typeof p!=='object'||Array.isArray(p))throw Error('Expected an object');return p as Obj;};
const str=(p:unknown,label:string):string=>{if(typeof p!=='string'||!p.trim())throw Error(label+' is required');return p;};
const only=(p:Obj,...keys:string[])=>{for(const k of Object.keys(p))if(!keys.includes(k))throw Error('Unknown field '+k);};
const pending=(j:ExternalJob)=>j.status==='SUBMITTING'||j.status==='SUBMITTED'||j.status==='RUNNING';
const terminal=(j:ExternalJob)=>j.status==='SUCCEEDED'||j.status==='FAILED';
/** An agent needs actual operation identity and state, not the owner's local status-tool command. */
const publicJob=({observer:_observer,...job}:ExternalJob)=>job;

/** Integration boundary: owner commands and authenticated attempt commands are separate. */
export class ExternalIntegration {
 readonly services=new PreparedServices();
 readonly jobs:ExternalJobStore;
 constructor(readonly domain:Domain,readonly project:ProjectConfigStore,readonly scheduler:Scheduler){
  this.jobs=new ExternalJobStore(domain.db,{consumerEnvironment:async job=>{
   this.assertObserverCwd(job.observer.cwd);
   const services=this.project.get().services;
   // The ordinary project environment is shared. Never expose other production targets
   // merely because a single release was authorized.
   const selected=job.environment==='production'?services.filter(s=>s.id===job.target||s.endpoint===job.target):services;
   return (await this.services.resolveEnvironment(selected,job.environment,job.environment==='production'&&!!job.productionAuthorizationId)).values;
  }});
 }
 private environment():Exclude<ServiceEnvironment,'production'>{
  const config=this.project.get().execution as {environment?:ServiceEnvironment};
  if(config.environment==='production')throw Error('Ordinary execution cannot use production credentials');
  return config.environment??'development';
 }
 /** Called at consumer launch. Do not include values in dispatch, session context or evidence. */
 credentials():Promise<ServiceEnvironmentResult>{
  return this.services.resolveEnvironment(this.project.get().services,this.environment());
 }
 private assertObserverCwd(cwd:string):void{
  if(!isAbsolute(cwd))throw Error('Observer working directory must be absolute');
  const actual=realpathSync(cwd);
  if(!statSync(actual).isDirectory())throw Error('Observer working directory must be a project directory');
  const match=this.project.get().repositories.some(r=>{
   if(r.kind!=='project')return false;
   try{const rel=relative(realpathSync(r.path),actual);return rel===''||(!isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+sep));}catch{return false;}
  });
  if(!match)throw Error('Observer working directory must be within a configured project repository');
 }
 private approvedTask(workflowId:string,taskId:string):Task{
  const task=this.domain.get<Task>('task',taskId),w=this.domain.get<Workflow>('workflow',workflowId);
  if(task.workflowId!==w.id||!task.approved||['CANCELLED','COMPLETED'].includes(task.status)||!['APPROVED','ACTIVE','PAUSED'].includes(w.status))throw Error('Approved task in a nonterminal workflow required');
  return task;
 }
 /** Owner-authenticated commands only: never call from Task MCP. */
 async dispatch(command:string,input:unknown):Promise<unknown>{
  const p=obj(input??{});
  switch(command){
   case 'service.diagnostics':{
    only(p,'environment');const environment=p.environment??this.environment();
    if(environment!=='development'&&environment!=='test')throw Error('Ordinary credential diagnostics require development or test environment');
    return this.services.diagnostics(this.project.get().services,environment);
   }
   case 'service.connectivity':{
    only(p,'serviceId','timeoutMs');const service=this.project.get().services.find(s=>s.id===str(p.serviceId,'Service ID'));
    if(!service)throw Error('Service is not configured');
    return this.services.connectivity(service,p.timeoutMs===undefined?3000:Number(p.timeoutMs));
   }
   case 'external.observers':only(p);return this.jobs.listObservers();
   case 'external.configureObserver':this.assertObserverCwd(str(p.cwd,'Observer working directory'));return this.jobs.configureObserver(p);
   case 'external.removeObserver':only(p,'provider');return this.jobs.removeObserver(str(p.provider,'Provider'));
   case 'external.testObserver':{
    only(p,'provider','operationRef','target');
    const provider=str(p.provider,'Provider'),saved=this.jobs.listObservers().find(x=>x.provider===provider);if(saved)this.assertObserverCwd(saved.cwd);
    // A trial is an ordinary run: it never receives production values.
    return this.jobs.testObserver(provider,str(p.operationRef,'Reference of a known job'),p.target===undefined?'':str(p.target,'Target'),(await this.credentials()).values);
   }
   case 'external.authorizations':only(p,'taskId');return this.jobs.listAuthorizations(p.taskId===undefined?undefined:str(p.taskId,'Task ID'));
   case 'external.revokeProduction':only(p,'id');return this.jobs.revokeProduction(str(p.id,'Permission ID'));
   case 'external.authorizeProduction':{
    this.approvedTask(str(p.workflowId,'Workflow ID'),str(p.taskId,'Task ID'));
    if(!this.jobs.listObservers().some(x=>x.provider===p.provider))throw Error('Configure the provider status-only observer before authorizing release');
    return this.jobs.authorizeProduction(p);
   }
   case 'external.list':
    only(p,'workflowId','taskId');return this.jobs.list({workflowId:p.workflowId===undefined?undefined:str(p.workflowId,'Workflow ID'),taskId:p.taskId===undefined?undefined:str(p.taskId,'Task ID')}).map(publicJob);
   case 'external.get':{
    only(p,'id');const id=str(p.id,'External operation ID');return {job:publicJob(this.jobs.get(id)),events:this.jobs.events(id)};
   }
   case 'external.attachReference':
    only(p,'id','operationRef');return publicJob(this.jobs.attachReference(str(p.id,'External operation ID'),str(p.operationRef,'Actual provider reference')));
   case 'external.retryObservation':
    only(p,'id','reason');return publicJob(this.jobs.retryObservation(str(p.id,'External operation ID'),str(p.reason,'Retry reason')));
   default:throw Error('Unknown external/service command');
  }
 }
 agentAction(credentialSubject:Attempt,action:string,input:unknown):unknown{
  const a=this.domain.get<Attempt>('attempt',credentialSubject.id),p=obj(input??{});
  if(a.status!=='RUNNING'||!a.taskId)throw Error('Active task attempt required');
  const task=this.approvedTask(a.workflowId,a.taskId);
  if(action==='external_list'){
   only(p);return this.jobs.list({workflowId:a.workflowId,taskId:task.id}).map(publicJob);
  }
  // Task authority is a work contract, not a per-service resource permission.
  if(!['implementation','assistance'].includes(a.kind)||!this.project.getProfile(a.profileId).enabled)throw Error('Enabled implementation attempt required to submit external operations');
  if(this.domain.get<Workflow>('workflow',a.workflowId).status!=='ACTIVE'||task.status!=='IN_PROGRESS')throw Error('Task must be active before external submission');
  if(action==='external_begin'){
   only(p,'provider','target','environment','submissionKey','productionAuthorizationId');
   const environment=p.environment??this.environment();
   if(environment!=='production'&&environment!==this.environment())throw Error('External operation must use configured project execution environment');
   // IDs are derived from the authenticated current attempt, never the tool payload.
   const result=this.jobs.begin({...p,environment,workflowId:a.workflowId,taskId:task.id,attemptId:a.id});
   return {created:result.created,job:publicJob(result.job)};
  }
  if(action==='external_attach_reference'){
   only(p,'id','operationRef');const job=this.jobs.get(str(p.id,'External operation ID'));
   if(job.workflowId!==a.workflowId||job.taskId!==task.id||job.attemptId!==a.id)throw Error('Submission belongs to a different attempt; the owner must reconcile any uncertain prior submission');
   return publicJob(this.jobs.attachReference(job.id,str(p.operationRef,'Actual provider reference')));
  }
  throw Error('Unknown external agent action');
 }
 /** What the owner allowed for this task and no release has used yet; the agent needs the ID to begin the release. */
 releases(taskId:string){return this.jobs.listAuthorizations(taskId).filter(a=>!a.jobId).map(({id,provider,target,reason})=>({productionAuthorizationId:id,provider,target,reason}));}
 /** Nonterminal provider waits remain blocked independently of worker capacity. */
 waiting(taskId:string):WaitReason[]{
  const jobs=this.jobs.list({taskId});
  // Keep historical failures for evidence, but a later actual success of the same
  // provider/target/environment settles that failed operation's current blocker.
  return jobs.filter((j,index)=>j.status!=='SUCCEEDED'&&!(j.status==='FAILED'&&jobs.slice(index+1).some(next=>next.provider===j.provider&&next.target===j.target&&next.environment===j.environment&&next.status==='SUCCEEDED'))).map(j=>({
   code:j.status==='UNKNOWN'?'EXTERNAL_UNKNOWN':j.status==='FAILED'?'EXTERNAL_FAILED':'EXTERNAL_WAIT',
   detail:j.provider+' '+j.target+' '+(j.operationRef??j.id)+' '+j.status+(j.reason?': '+j.reason:'')
  }));
 }
 /** A successful natural process exit may occur before the engine can request a yield.
  * Preserve the continuation even if the observer already saw a terminal result. */
 checkpointed(a:Attempt):boolean{
  if(!a.taskId||!['implementation','assistance'].includes(a.kind))return false;
  const reports=this.scheduler.reports(a.id);
  const checkpoint=reports.findLast(r=>r.action==='report_continuation');
  return !!checkpoint&&!reports.some(r=>r.action==='submit'||r.action==='report_assistance_result')&&this.jobs.list({taskId:a.taskId}).some(j=>j.attemptId===a.id&&j.createdAt<=checkpoint.createdAt);
 }
 /** First explicitly checkpointed wait yields, including uncertain submissions. */
 shouldYield(a:Attempt):boolean{
  if(a.status!=='RUNNING'||!a.taskId||!this.checkpointed(a))return false;
  const report=this.scheduler.reports(a.id).findLast(r=>r.action==='report_continuation');
  return !!report&&this.jobs.list({taskId:a.taskId}).some(j=>j.attemptId===a.id&&(pending(j)||j.status==='UNKNOWN')&&j.createdAt<=report.createdAt);
 }
 /** Continuation can report actual failure as evidence, rather than poll the model. */
 continuation(taskId:string):ReturnType<typeof publicJob>[]{
  return this.jobs.list({taskId}).filter(terminal).map(publicJob);
 }
 reconcile(){return this.jobs.reconcile();}
 settleAttempt(id:string){return this.jobs.settleAttempt(id);}
 observeDue(){return this.jobs.observeDue();}
 settleObservers(){return this.jobs.settleObservers();}
}
