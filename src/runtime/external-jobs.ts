import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { ServiceEnvironment } from '../project/services.js';

const exec=promisify(execFile);
const now=()=>new Date().toISOString();
type Obj=Record<string,unknown>;
const object=(v:unknown,label:string):Obj=>{if(!v||typeof v!=='object'||Array.isArray(v))throw Error(label+' must be an object');return v as Obj;};
const text=(v:unknown,label:string):string=>{if(typeof v!=='string'||!v.trim()||/[\0\r\n]/.test(v))throw Error(label+' is required');return v;};
const integer=(v:unknown,label:string,min:number,max:number):number=>{if(typeof v!=='number'||!Number.isSafeInteger(v)||v<min||v>max)throw Error(label+' must be between '+min+' and '+max);return v;};
const only=(o:Obj,keys:string[])=>{for(const k of Object.keys(o))if(!keys.includes(k))throw Error('Unknown field '+k);};
const environment=(v:unknown):ServiceEnvironment=>{if(v!=='development'&&v!=='test'&&v!=='production')throw Error('Invalid target environment');return v;};
export type ExternalJobStatus='SUBMITTING'|'SUBMITTED'|'RUNNING'|'SUCCEEDED'|'FAILED'|'UNKNOWN';
/** Owner-supplied status-only tool. Output contract: JSON {operationRef, status}; no submit command. */
export interface ExternalObserver {
  provider:string; executable:string;args:string[];cwd:string;timeoutMs:number;intervalMs:number;maxChecks:number;
}
export interface ExternalJob {
  id:string;workflowId:string;taskId:string;attemptId:string;provider:string;target:string;environment:ServiceEnvironment;submissionKey:string;
  status:ExternalJobStatus;operationRef?:string;productionAuthorizationId?:string;
  createdAt:string;updatedAt:string;lastObservedAt?:string;nextCheckAt?:string;endedAt?:string;reason?:string;
  observations:number;observer:ExternalObserver;
}
interface ProductionAuthorization {
  id:string;workflowId:string;taskId:string;provider:string;target:string;reason:string;createdAt:string;
}
export interface ExternalJobOptions {
  /** Called only for an already authorized target. Values are process-local and never persisted. */
  consumerEnvironment?:(job:ExternalJob)=>Promise<Record<string,string>>;
}
function statusEnvironment():NodeJS.ProcessEnv {
  const keys=new Set(['PATH','HOME','USER','LOGNAME','SYSTEMROOT','USERPROFILE','TEMP','TMP','TMPDIR','LANG','SSL_CERT_FILE','SSL_CERT_DIR','NODE_EXTRA_CA_CERTS','HTTP_PROXY','HTTPS_PROXY','NO_PROXY','http_proxy','https_proxy','no_proxy']);
  return Object.fromEntries(Object.entries(process.env).filter(([k])=>keys.has(k)||k.startsWith('LC_')));
}
function observer(raw:unknown):ExternalObserver {
  const o=object(raw,'Observer');only(o,['provider','executable','args','cwd','timeoutMs','intervalMs','maxChecks']);
  if(!Array.isArray(o.args)||o.args.some(x=>typeof x!=='string'||x.includes('\0')))throw Error('Observer args must be strings');
  const args=o.args as string[];
  if(!args.some(a=>a==='{operationRef}'||/^--[A-Za-z][A-Za-z0-9-]*=\{operationRef\}$/.test(a)))throw Error('Status command args must include {operationRef} as an argument value');
  if(args.some(a=>/\{operationRef\}|\{target\}/.test(a)&&! /^(?:--[A-Za-z][A-Za-z0-9-]*=)?\{(?:operationRef|target)\}$/.test(a)))throw Error('Observer substitutions must be complete argument values');
  return {provider:text(o.provider,'Provider'),executable:text(o.executable,'Executable'),args:[...args],cwd:text(o.cwd,'Working directory'),timeoutMs:integer(o.timeoutMs??10_000,'Status timeout',100,60_000),intervalMs:integer(o.intervalMs??30_000,'Observation interval',1000,3_600_000),maxChecks:integer(o.maxChecks??120,'Maximum observations',1,1000)};
}
function operationReference(value:unknown):string{
  const ref=text(value,'Actual operation reference');
  if(ref.length>512||ref.startsWith('-')||/\s/.test(ref))throw Error('Use a non-secret provider operation identifier');
  if(ref.includes('://')){
    const url=new URL(ref);
    if(url.username||url.password||url.search||url.hash)throw Error('Operation reference must not contain credentials or URL query values');
  }
  return ref;
}
function jobTerminal(status:ExternalJobStatus){return status==='SUCCEEDED'||status==='FAILED';}
function providerResult(raw:string,operationRef:string):'SUBMITTED'|'RUNNING'|'SUCCEEDED'|'FAILED'{
  let o:Obj;try{o=object(JSON.parse(raw),'Status output');}catch{throw Error('Status tool did not return the expected JSON result');}
  if(o.operationRef!==operationRef)throw Error('Status tool returned a different operation reference');
  if(o.status!=='SUBMITTED'&&o.status!=='RUNNING'&&o.status!=='SUCCEEDED'&&o.status!=='FAILED')throw Error('Status tool returned an unrecognized status');
  return o.status;
}
/** Durable external job reference and status observation. Never submits an external job itself. */
export class ExternalJobStore {
  private inflight=new Map<string,Promise<ExternalJob>>();
  constructor(private readonly db:DatabaseSync,private readonly options:ExternalJobOptions={}){
    db.exec(`CREATE TABLE IF NOT EXISTS external_observers(provider TEXT PRIMARY KEY,body TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS external_production_authorizations(id TEXT PRIMARY KEY,body TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS external_jobs(
        id TEXT PRIMARY KEY,workflow_id TEXT NOT NULL,task_id TEXT NOT NULL,submission_key TEXT NOT NULL,
        provider TEXT NOT NULL,target TEXT NOT NULL,operation_ref TEXT,body TEXT NOT NULL,
        UNIQUE(workflow_id,task_id,submission_key),UNIQUE(provider,target,operation_ref));
      CREATE TABLE IF NOT EXISTS external_job_events(seq INTEGER PRIMARY KEY,job_id TEXT NOT NULL,at TEXT NOT NULL,kind TEXT NOT NULL,body TEXT NOT NULL);`);
  }
  configureObserver(input:unknown):ExternalObserver{
    const value=observer(input);
    this.db.prepare('INSERT INTO external_observers VALUES (?,?) ON CONFLICT(provider) DO UPDATE SET body=excluded.body').run(value.provider,JSON.stringify(value));
    return structuredClone(value);
  }
  listObservers():ExternalObserver[]{return this.db.prepare('SELECT body FROM external_observers ORDER BY provider').all().map(r=>JSON.parse(String(r.body)));}
  /** Running jobs keep the command that they started with. */
  removeObserver(provider:string):{provider:string;removed:true}{
    if(!this.db.prepare('DELETE FROM external_observers WHERE provider=?').run(provider).changes)throw Error('Unknown provider: '+provider);
    return {provider,removed:true};
  }
  /** Runs the saved status command once for a job that the owner knows. Nothing is recorded; the output itself is never returned. */
  async testObserver(provider:string,operationRef:string,target:string,values:Record<string,string>):Promise<{provider:string;ok:boolean;status?:string;reason?:string}>{
    const o=this.listObservers().find(x=>x.provider===provider);if(!o)throw Error('Unknown provider: '+provider);
    const timeout=Math.min(o.timeoutMs,8000);
    try{return {provider,ok:true,status:await this.readStatus({...o,timeoutMs:timeout},operationReference(operationRef),target,values)};}
    catch(e){
      const x=e as NodeJS.ErrnoException&{killed?:boolean};
      return {provider,ok:false,reason:x.code==='ENOENT'?'The command was not found':x.killed?'The command did not answer within '+Math.round(timeout/100)/10+' seconds':typeof x.code==='number'?'The command ended with exit code '+x.code:x.code?'The command could not run ('+x.code+')':x.message};
    }
  }
  private async readStatus(o:ExternalObserver,ref:string,target:string,values:Record<string,string>){
    const args=o.args.map(a=>a.replaceAll('{operationRef}',()=>ref).replaceAll('{target}',()=>target));
    const result=await exec(o.executable,args,{cwd:o.cwd,env:{...statusEnvironment(),...values},encoding:'utf8',timeout:o.timeoutMs,maxBuffer:128*1024,windowsHide:true,killSignal:'SIGKILL'});
    return providerResult(result.stdout,ref);
  }
  /** Permissions with the job that used them; each one allows a single release. */
  listAuthorizations(taskId?:string):(ProductionAuthorization&{jobId?:string})[]{
    const jobs=this.list();
    return this.db.prepare('SELECT body FROM external_production_authorizations ORDER BY rowid').all().map(r=>JSON.parse(String(r.body)) as ProductionAuthorization).filter(a=>!taskId||a.taskId===taskId).map(a=>({...a,jobId:jobs.find(j=>j.productionAuthorizationId===a.id)?.id}));
  }
  revokeProduction(id:string):{id:string;revoked:true}{
    const a=this.listAuthorizations().find(x=>x.id===id);if(!a)throw Error('Unknown production permission');
    if(a.jobId)throw Error('This permission has already been used by a release');
    this.db.prepare('DELETE FROM external_production_authorizations WHERE id=?').run(id);return {id,revoked:true};
  }
  authorizeProduction(input:unknown):ProductionAuthorization{
    const o=object(input,'Production authorization');only(o,['workflowId','taskId','provider','target','reason']);
    const a:ProductionAuthorization={id:randomUUID(),workflowId:text(o.workflowId,'Workflow ID'),taskId:text(o.taskId,'Task ID'),provider:text(o.provider,'Provider'),target:text(o.target,'Target'),reason:text(o.reason,'Release authorization reason'),createdAt:now()};
    if(this.listAuthorizations(a.taskId).some(x=>!x.jobId&&x.provider===a.provider&&x.target===a.target))throw Error('This release is already allowed and has not been used yet');
    this.db.prepare('INSERT INTO external_production_authorizations VALUES (?,?)').run(a.id,JSON.stringify(a));return a;
  }
  private getAuthorization(id:string):ProductionAuthorization|undefined{const r=this.db.prepare('SELECT body FROM external_production_authorizations WHERE id=?').get(id);return r?JSON.parse(String(r.body)):undefined;}
  get(id:string):ExternalJob{const row=this.db.prepare('SELECT body FROM external_jobs WHERE id=?').get(id);if(!row)throw Error('Unknown external operation');return JSON.parse(String(row.body));}
  list(filter:{workflowId?:string;taskId?:string}={}):ExternalJob[]{
    return this.db.prepare('SELECT body FROM external_jobs ORDER BY rowid').all().map(r=>JSON.parse(String(r.body)) as ExternalJob).filter(j=>(!filter.workflowId||j.workflowId===filter.workflowId)&&(!filter.taskId||j.taskId===filter.taskId));
  }
  events(id:string){return this.db.prepare('SELECT at,kind,body FROM external_job_events WHERE job_id=? ORDER BY seq').all(id).map(r=>({...r,body:JSON.parse(String(r.body))}));}
  /** Persist a durable intent before a caller submits. created:false means do not resubmit. */
  begin(input:unknown):{job:ExternalJob;created:boolean}{
    const o=object(input,'External job intent');only(o,['workflowId','taskId','attemptId','provider','target','environment','submissionKey','productionAuthorizationId']);
    const basis={workflowId:text(o.workflowId,'Workflow ID'),taskId:text(o.taskId,'Task ID'),attemptId:text(o.attemptId,'Attempt ID'),provider:text(o.provider,'Provider'),target:text(o.target,'Target'),environment:environment(o.environment),submissionKey:text(o.submissionKey,'Submission key')};
    const prior=this.db.prepare('SELECT body FROM external_jobs WHERE workflow_id=? AND task_id=? AND submission_key=?').get(basis.workflowId,basis.taskId,basis.submissionKey);
    if(prior){
      const job=JSON.parse(String(prior.body)) as ExternalJob;
      if(job.provider!==basis.provider||job.target!==basis.target||job.environment!==basis.environment)throw Error('Existing external submission key belongs to a different target; reconcile before new submission');
      return {job,created:false};
    }
    const unresolved=this.list({workflowId:basis.workflowId,taskId:basis.taskId}).find(j=>j.provider===basis.provider&&j.target===basis.target&&j.environment===basis.environment&&!jobTerminal(j.status));
    if(unresolved)return {job:unresolved,created:false};
    let productionAuthorizationId:string|undefined;
    if(basis.environment==='production'){
      productionAuthorizationId=text(o.productionAuthorizationId,'Production authorization ID');
      const a=this.getAuthorization(productionAuthorizationId);
      if(!a||a.workflowId!==basis.workflowId||a.taskId!==basis.taskId||a.provider!==basis.provider||a.target!==basis.target)throw Error('Production deployment requires explicit authorization for this task and target');
      if(this.list().some(j=>j.productionAuthorizationId===productionAuthorizationId))throw Error('Release authorization has already been used; reconcile the existing operation');
    }
    const chosen=this.listObservers().find(x=>x.provider===basis.provider);
    if(!chosen)throw Error('Configure the provider status-only observer before submitting an external job');
    const job:ExternalJob={id:randomUUID(),...basis,productionAuthorizationId,status:'SUBMITTING',createdAt:now(),updatedAt:now(),observations:0,observer:chosen};
    this.db.exec('BEGIN IMMEDIATE');
    try{
      this.db.prepare('INSERT INTO external_jobs VALUES (?,?,?,?,?,?,?,?)').run(job.id,job.workflowId,job.taskId,job.submissionKey,job.provider,job.target,null,JSON.stringify(job));
      this.event(job,'submission.intent');
      this.db.exec('COMMIT');
    }catch(e){this.db.exec('ROLLBACK');throw e;}
    return {job,created:true};
  }
  attachReference(id:string,operationRef:string):ExternalJob{
    const job=this.get(id),ref=operationReference(operationRef);
    if(job.operationRef){if(job.operationRef===ref)return job;throw Error('External operation already has a different reference');}
    if(job.status!=='SUBMITTING'&&job.status!=='UNKNOWN')throw Error('No unresolved submission intent');
    return this.update({...job,operationRef:ref,status:'SUBMITTED',reason:undefined,nextCheckAt:now()},'submission.reference');
  }
  markSubmissionUnknown(id:string,reason:string):ExternalJob{
    const job=this.get(id);
    if(job.status!=='SUBMITTING')return job;
    return this.update({...job,status:'UNKNOWN',reason:text(reason,'Reconciliation reason'),nextCheckAt:undefined},'submission.uncertain');
  }
  settleAttempt(attemptId:string):ExternalJob[]{
    return this.list().filter(j=>j.attemptId===attemptId&&j.status==='SUBMITTING').map(j=>this.markSubmissionUnknown(j.id,'Submitting attempt settled before recording provider reference; do not resubmit. Inspect actual provider operation.'));
  }
  reconcile():ExternalJob[]{return this.list().filter(j=>j.status==='SUBMITTING').map(j=>this.markSubmissionUnknown(j.id,'Submission interrupted before actual operation reference was recorded; do not resubmit. Find the operation at its provider and attach the reference.'));}
  retryObservation(id:string,reason:string):ExternalJob{
    const job=this.get(id);
    if(job.status!=='UNKNOWN'||!job.operationRef)throw Error('Only an uncertain operation with an actual provider reference can resume observation');
    return this.update({...job,status:'SUBMITTED',observations:0,reason:text(reason,'Observation retry reason'),nextCheckAt:now()},'observation.retry');
  }
  observe(id:string):Promise<ExternalJob>{
    const live=this.inflight.get(id);if(live)return live;
    const pending=this.doObserve(id);this.inflight.set(id,pending);void pending.finally(()=>this.inflight.delete(id)).catch(()=>{});
    return pending;
  }
  /** Schedule this independently of model/worker lifetime. One round of due jobs, no internal busy loop. */
  async observeDue(nowMs=Date.now()):Promise<ExternalJob[]>{
    const due=this.list().filter(j=>j.operationRef&&(j.status==='SUBMITTED'||j.status==='RUNNING')&&j.nextCheckAt&&Date.parse(j.nextCheckAt)<=nowMs);
    // Sequential status calls bound concurrency independently of worker slots.
    const results:ExternalJob[]=[];
    for(const job of due)results.push(await this.observe(job.id));
    return results;
  }
  private async doObserve(id:string):Promise<ExternalJob>{
    let job=this.get(id);
    if(jobTerminal(job.status)||job.status==='UNKNOWN'||!job.operationRef) return job;
    if(job.status!=='SUBMITTED'&&job.status!=='RUNNING')return job;
    const ref=job.operationRef;
    const o=job.observer;
    if(job.observations>=o.maxChecks)return this.update({...job,status:'UNKNOWN',reason:'Status observation limit reached; inspect provider and explicitly resume observation',nextCheckAt:undefined},'observation.uncertain');
    job=this.update({...job,observations:job.observations+1,lastObservedAt:now(),nextCheckAt:new Date(Date.now()+o.intervalMs).toISOString()},'observation.started');
    try{
      const status=await this.readStatus(o,ref,job.target,this.options.consumerEnvironment?await this.options.consumerEnvironment(job):{});
      const exhausted=job.observations>=o.maxChecks&&!jobTerminal(status);
      if(exhausted)return this.update({...job,status:'UNKNOWN',reason:'Status observation limit reached while provider operation remains pending',nextCheckAt:undefined},'observation.uncertain');
      return this.update({...job,status,reason:undefined,nextCheckAt:jobTerminal(status)?undefined:new Date(Date.now()+o.intervalMs).toISOString(),endedAt:jobTerminal(status)?now():undefined},'observation.status');
    }catch{
      // No raw stdout/stderr, command errors or injected environment values persist.
      return this.update({...job,status:'UNKNOWN',reason:'Provider status check unavailable or invalid; inspect configured tooling and resume observation of existing reference',nextCheckAt:undefined},'observation.uncertain');
    }
  }
  async settleObservers():Promise<void>{await Promise.allSettled([...this.inflight.values()]);}
  private event(job:ExternalJob,kind:string){this.db.prepare('INSERT INTO external_job_events(job_id,at,kind,body) VALUES (?,?,?,?)').run(job.id,now(),kind,JSON.stringify({status:job.status,observations:job.observations,operationRef:job.operationRef,reason:job.reason}));}
  private update(job:ExternalJob,kind:string):ExternalJob{
    const next={...job,updatedAt:now()};
    this.db.exec('BEGIN IMMEDIATE');
    try{this.db.prepare('UPDATE external_jobs SET operation_ref=?,body=? WHERE id=?').run(next.operationRef??null,JSON.stringify(next),next.id);this.event(next,kind);this.db.exec('COMMIT');}
    catch(e){this.db.exec('ROLLBACK');throw e;}
    return next;
  }
}
