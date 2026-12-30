import { randomUUID } from 'node:crypto';
import { Domain, outsideScope, type Attempt, type Task, type Workflow, type AttemptKind, type Submission, type Check, type Review, type Decision } from '../domain/index.js';
import { type ProjectConfigStore } from '../project/config.js';
import { Reservations, conflicting, normalizePath, type Reservation, type WritePath } from './reservations.js';

type Obj = Record<string, unknown>;
type Waiting = { code: string; detail?: string };
type Intent = Omit<Reservation, 'attemptId'> & { context?: unknown; desiredResult?: string; issueId?: string; continuation?: unknown };
type SemanticIssue = { id: string; workflowId:string; taskId?:string; category:string; description:string; status:'PENDING'|'RESOLVED'|'BLOCKED'; attemptId?:string; /** The run that reported it. */ source?:string; tries:number; resolution?:unknown; /** Set when the owner settled it instead of the coordinator. */ resolvedBy?:'owner'; reason?:string };
type Report = { id:string; attemptId:string; workflowId:string; taskId?:string; action:string; content:Obj; createdAt:string };
const object=(v:unknown):Obj=>{ if(!v||typeof v!=='object'||Array.isArray(v))throw Error('Expected object');return v as Obj; };
const str=(v:unknown,k:string)=>{if(typeof v!=='string'||!v.trim()) throw Error(k+' is required'); return v;};
const worker=(a:Attempt)=>!['planning','coordination'].includes(a.kind);
const isWriting=(a:Attempt)=>['implementation','assistance'].includes(a.kind);
const active=(a:Attempt)=>a.status==='QUEUED'||a.status==='RUNNING';
const parse=<T>(row:Record<string,unknown>):T=>JSON.parse(String(row.body)) as T;
const roleFor=(kind:AttemptKind,role:string)=>kind==='planning'?role==='planning':kind==='coordination'?role==='coordinator':kind==='verification'?['code-review','test-qa','security-review'].includes(role):kind==='investigation'?['development','devops','planning','test-qa','security-review'].includes(role):kind==='assistance'?['development','devops','code-review','test-qa','security-review'].includes(role):['development','devops'].includes(role);

/** One synchronous scheduler on the engine's writer. No process launch or filesystem scan here. */
export class Scheduler {
 readonly reservations:Reservations;
 constructor(readonly domain:Domain, readonly project:ProjectConfigStore, private readonly launchBlocker?: (a:Attempt)=>Waiting|undefined,private readonly taskBlockers?: (t:Task)=>Waiting[]){
  this.reservations=new Reservations(domain.db);
  domain.db.exec(`CREATE TABLE IF NOT EXISTS scheduler_intents (id TEXT PRIMARY KEY,body TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS scheduler_issues (id TEXT PRIMARY KEY,body TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS scheduler_reports (id TEXT PRIMARY KEY,body TEXT NOT NULL);`);
 }
 private store(table:'scheduler_intents'|'scheduler_issues'|'scheduler_reports',id:string,value:unknown){
  this.domain.db.prepare('INSERT INTO '+table+' VALUES (?,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body').run(id,JSON.stringify(value));
 }
 private read<T>(table:'scheduler_intents'|'scheduler_issues'|'scheduler_reports',id:string):T|undefined {
  const row=this.domain.db.prepare('SELECT body FROM '+table+' WHERE id=?').get(id);return row&&parse<T>(row);
 }
 private all<T>(table:'scheduler_issues'|'scheduler_reports'):T[]{return this.domain.db.prepare('SELECT body FROM '+table+' ORDER BY rowid').all().map(parse<T>);}
 issues(){return this.all<SemanticIssue>('scheduler_issues');}
 private withdrawn(i:SemanticIssue){return !!i.taskId&&this.domain.get<Task>('task',i.taskId).status==='CANCELLED';}
 blockingIssues(t:Task){return this.issues().filter(i=>i.workflowId===t.workflowId&&i.status!=='RESOLVED'&&!this.withdrawn(i)&&(!i.taskId||i.taskId===t.id||i.taskId===t.parentId||this.domain.list<Task>('task',{workflowId:t.workflowId}).some(c=>c.id===i.taskId&&c.parentId===t.id)));}
 reports(attemptId?:string){return this.all<Report>('scheduler_reports').filter(r=>!attemptId||r.attemptId===attemptId);}
 private validateIntent(task:Task|undefined,raw:unknown,defaults:Intent):Intent {
  const a=raw===undefined?{}:object(raw);
  const paths=a.writes===undefined?defaults.writes:a.writes;
  const resources=a.resources===undefined?defaults.resources:a.resources;
  if(!Array.isArray(paths)||!Array.isArray(resources))throw Error('Writes/resources require arrays');
  const writes:WritePath[]=paths.map(p=>{const w=object(p);return {repoId:str(w.repoId,'repoId'),path:normalizePath(w.path===''?'.':str(w.path,'path'))};});
  const rs=resources.map(r=>str(r,'resource'));
  const repos=this.project.get().repositories;
  for(const w of writes){
   if(!repos.some(r=>r.id===w.repoId&&r.kind==='project'))throw Error('Unknown or reference-only write repository: '+w.repoId);
   if(!task?.scope.writes.some(p=>{const root=normalizePath(p.path);return p.repoId===w.repoId&&(!root||w.path===root||w.path.startsWith(root+'/'));}))throw Error('Write exceeds approved task scope');
  }
  if(rs.some(r=>!task?.scope.resources.includes(r)))throw Error('Resource reservation exceeds declared task scope');
  return {...defaults,writes,resources:[...new Set(rs)],context:a.context??defaults.context,desiredResult:typeof a.desiredResult==='string'?a.desiredResult:defaults.desiredResult,continuation:a.continuation??defaults.continuation};
 }
 intent(a:Attempt):Intent {
  const saved=this.read<Intent>('scheduler_intents',a.id);
  if(saved)return saved;
  const task=a.taskId?this.domain.get<Task>('task',a.taskId):undefined;
  const d:Intent={writes:a.kind==='implementation'?task?.scope.writes??[]:[],resources:a.kind==='implementation'?task?.scope.resources??[]:[]};
  return this.validateIntent(task,undefined,d);
 }
 queue(input:unknown):Attempt {
  const p=object(input);
  const profile=this.project.snapshotProfile(str(p.profileId,'profileId'));
  const kind=str(p.kind,'kind') as AttemptKind;
  if(!roleFor(kind,profile.role))throw Error('Profile role cannot execute '+kind);
  const task=p.taskId?this.domain.get<Task>('task',str(p.taskId,'taskId')):undefined;
  if(kind==='verification'&&task&&(task.scope.writes.length||task.requiredDelivery)&&(!task.submissionId||!this.domain.get<Submission>('submission',task.submissionId).candidateDigest))throw Error('Capture source candidate before verification');
  const d:Intent={writes:kind==='implementation'?task?.scope.writes??[]:[],resources:kind==='implementation'?task?.scope.resources??[]:[]};
  const intent=this.validateIntent(task,p.intent,d);
  const correction=kind==='implementation'&&task?this.correction(task):undefined;
  if(correction){if(intent.continuation)intent.continuation={...(intent.continuation as Obj),correction};else intent.context={correction};}
  if((!['implementation','assistance'].includes(kind)||!['development','devops'].includes(profile.role))&&intent.writes.length)throw Error('Non-writing role cannot declare source changes');
  const a=this.domain.execute('attempt.create',p) as Attempt;
  this.store('scheduler_intents',a.id,intent);
  return a;
 }
 /** Why the last result was sent back. A new session cannot know this, and finished-looking source would make it submit the same result again. */
 private correction(t:Task):Obj|undefined{
  const last=this.domain.list<Submission>('submission',{taskId:t.id}).at(-1);
  if(!last||t.submissionId)return;
  const events=this.domain.execute('event.list',{workflowId:t.workflowId,taskId:t.id}) as {name:string;reason?:string}[];
  const reopened=events.slice(events.findLastIndex(e=>e.name==='task.submitted')+1).findLast(e=>e.name==='task.reopened');
  if(!reopened)return;
  const evidence=this.domain.list<Attempt>('attempt',{taskId:t.id}).filter(a=>a.kind==='verification'&&a.submissionId===last.id).flatMap(a=>this.reports(a.id)).filter(r=>r.content.result==='FAIL');
  return {instruction:'Your result was sent back. The source already holds that result and it is not acceptable as it is. Correct what is listed here within the approved scope, check it, and then submit. Do not submit the unchanged result again; if you disagree with a finding, use report_blocker with the reason.',
   reason:reopened.reason,submissionId:last.id,
   findings:evidence.filter(r=>r.action==='review').map(r=>r.content.findings),
   failedCriteria:evidence.filter(r=>r.action==='check').map(r=>({criterionId:r.content.criterionId,evidence:r.content.evidence}))};
 }
 waiting(a:Attempt):Waiting[]{
  if(a.status!=='QUEUED')return [{code:'NOT_QUEUED'}];
  const w=this.domain.get<Workflow>('workflow',a.workflowId);
  const reasons:Waiting[]=[];
  const blocked=this.launchBlocker?.(a);if(blocked)reasons.push(blocked);
  if(a.kind==='planning'?['PAUSED','COMPLETED','CANCELLED'].includes(w.status):w.status!=='ACTIVE')reasons.push({code:'WORKFLOW_NOT_ACTIVE',detail:w.status});
  if(this.domain.list<Workflow>('workflow').some(x=>x.id!==w.id&&x.status==='ACTIVE'))reasons.push({code:'OTHER_WORKFLOW_ACTIVE'});
  const running=this.domain.list<Attempt>('attempt').filter(x=>x.status==='RUNNING');
  if(running.some(x=>x.workflowId!==w.id))reasons.push({code:'OTHER_WORKFLOW_UNSETTLED'});
  try{const profile=this.project.snapshotProfile(a.profileId);if(!roleFor(a.kind,profile.role))reasons.push({code:'PROFILE_ROLE_MISMATCH'});if(profile.executionContext==='host'&&isWriting(a)&&['development','devops'].includes(profile.role)&&(!this.project.get().policy.allowHostWork||!a.taskId||!this.domain.get<Task>('task',a.taskId).hostWorkAuthorized))reasons.push({code:'HOST_WORK_NOT_AUTHORIZED'});}
  catch(e){reasons.push({code:'PROFILE_UNAVAILABLE',detail:String(e)});}
  if(worker(a)&&running.filter(worker).length>=this.project.get().execution.capacity)reasons.push({code:'CAPACITY'});
  if(a.kind==='coordination'&&running.some(x=>x.kind==='coordination'))reasons.push({code:'COORDINATOR_BUSY'});
  if(a.taskId){
   const t=this.domain.get<Task>('task',a.taskId);
   if(a.kind==='implementation'){
    reasons.push(...this.domain.eligibility(t.id,a.id).reasons);
    for(const issue of this.blockingIssues(t))reasons.push({code:'SEMANTIC_ISSUE',detail:issue.id});
   }
   if(a.kind==='assistance'){
    for(const issue of this.blockingIssues(t))reasons.push({code:'SEMANTIC_ISSUE',detail:issue.id});
    if(t.status!=='IN_PROGRESS')reasons.push({code:'TASK_NOT_IN_PROGRESS'});
    reasons.push(...this.domain.eligibility(t.id).reasons.filter(r=>['APPROVAL_REQUIRED','WORKFLOW_NOT_ACTIVE','DEPENDENCY','OWNER_DECISION','PARENT_TERMINAL'].includes(r.code)));
   }
   if(a.kind==='verification'){
    for(const issue of this.blockingIssues(t))reasons.push({code:'SEMANTIC_ISSUE',detail:issue.id});
    if(t.status!=='IN_REVIEW')reasons.push({code:'TASK_NOT_IN_REVIEW'});
    reasons.push(...this.domain.eligibility(t.id).reasons.filter(r=>['APPROVAL_REQUIRED','WORKFLOW_NOT_ACTIVE','DEPENDENCY','OWNER_DECISION','PARENT_TERMINAL','PARENT_APPROVAL_REQUIRED'].includes(r.code)));
   }
  }
  try{const i=this.intent(a);if(isWriting(a)&&a.taskId)for(const hit of this.reviewed(this.domain.get<Task>('task',a.taskId),i.writes))reasons.push({code:'REVIEW_CONFLICT',detail:hit.taskId});
   for(const hit of conflicting({attemptId:a.id,...i},this.reservations.list()))reasons.push({code:'RESOURCE_CONFLICT',detail:hit.attemptId+': '+hit.subject});}
  catch(e){reasons.push({code:'INVALID_INTENT',detail:String(e)});}
  return reasons;
 }
 /** A submitted change is reviewed as it lies in the shared folder, so nobody else may write its files until it is accepted. */
 private reviewed(task:Task|undefined,writes:WritePath[]):{taskId:string;subject:string}[]{
  if(!task||!writes.length)return [];
  const all=new Map(this.domain.list<Task>('task').map(t=>[t.id,t])),live=new Set(this.domain.list<Workflow>('workflow').filter(w=>w.status==='ACTIVE'||w.status==='PAUSED').map(w=>w.id));
  const own=new Set([task.id,task.parentId]);
  // A result that itself waits for this task cannot be accepted first; holding this task back would stop both.
  const waitsForThis=(id:string,seen=new Set<string>()):boolean=>{
   if(own.has(id))return true;if(seen.has(id))return false;seen.add(id);const t=all.get(id);
   return !!t&&[...t.dependencies,...(t.parentId?all.get(t.parentId)?.dependencies??[]:[])].some(d=>waitsForThis(d,seen));
  };
  return [...all.values()].filter(t=>t.status==='IN_REVIEW'&&live.has(t.workflowId)&&!own.has(t.id)&&t.parentId!==task.id&&t.scope.writes.length&&!waitsForThis(t.id))
   .flatMap(t=>conflicting({attemptId:'',writes,resources:[]},[{attemptId:t.id,writes:[...t.scope.writes,...outsideScope(t.submissionId?this.domain.get<Submission>('submission',t.submissionId):undefined)],resources:[]}]).slice(0,1).map(c=>({taskId:t.id,subject:c.subject})));
 }
 /** Returns newly admitted attempts; caller immediately starts supervised processes. */
 admit():Attempt[]{
  const admitted:Attempt[]=[];
  for(const a of this.domain.list<Attempt>('attempt').filter(x=>x.status==='QUEUED').sort((a,b)=>Number(b.kind==='assistance')-Number(a.kind==='assistance'))){
   if(this.waiting(a).length)continue;
   const intent=this.intent(a);
   if(this.reservations.acquire({attemptId:a.id,...intent}).length)continue;
   try { admitted.push(this.domain.execute('attempt.start',{id:a.id}) as Attempt); }
   catch(e){this.reservations.release(a.id);this.report(a,'admission.error',{message:String(e)});}
  }
  return admitted;
 }
 /** Called by engine only after confirmed process settlement; never from MCP. */
 settle(attemptId:string,outcome:'SUCCEEDED'|'FAILED'|'CANCELLED',reason?:string):Attempt{
  // The end of a run and its results are stored together: a crash between them would lose the results.
  const db=this.domain.db;if(db.isTransaction)return this.applySettlement(attemptId,outcome,reason);
  db.exec('BEGIN IMMEDIATE');
  try{const a=this.applySettlement(attemptId,outcome,reason);db.exec('COMMIT');return a;}catch(e){db.exec('ROLLBACK');throw e;}
 }
 private applySettlement(attemptId:string,outcome:'SUCCEEDED'|'FAILED'|'CANCELLED',reason?:string):Attempt{
  const a=this.domain.execute('attempt.finish',{id:attemptId,outcome,reason}) as Attempt;
  this.reservations.release(a.id);
  for(const issue of this.issues().filter(i=>i.attemptId===a.id&&i.status==='PENDING')){
   // A nonproductive exit is terminal until explicitly retried for a concrete reason.
   issue.status='BLOCKED';issue.reason=reason??'Coordinator exited without recording issue resolution';this.store('scheduler_issues',issue.id,issue);
  }
  if(a.taskId&&outcome==='SUCCEEDED'){
   // An agent may correct what it handed in while it still runs: only its last word on each subject counts.
   const subject=(r:Report)=>r.action==='check'?'check '+String(r.content.criterionId):r.action;
   const staged=this.reports(a.id).filter((r,i,all)=>['submit','review','check'].includes(r.action)&&!all.slice(i+1).some(x=>subject(x)===subject(r)));
   for(const r of staged){
    try{
     if(r.action==='submit'){
       if(this.blockingIssues(this.domain.get<Task>('task',a.taskId)).length)throw Error('Resolve applicable semantic blockers before submission');
       const sub=this.domain.execute('task.submit',{...r.content,id:a.taskId}) as Submission;
       if(Array.isArray(r.content.checks))for(const item of r.content.checks){const check=object(item);this.domain.execute('task.check',{...check,id:a.taskId,submissionId:sub.id});if(check.result==='FAIL')break;}
     }
     if(r.action==='review')this.domain.execute('task.review',{...r.content,id:a.taskId,attemptId:a.id});
     if(r.action==='check')this.domain.execute('task.check',{...r.content,id:a.taskId});
    }catch(e){this.report(a,'result.blocked',{reportId:r.id,message:String(e)});}
   }
  }
  return a;
 }
 report(a:Attempt,action:string,content:Obj):Report{
  const r:Report={id:randomUUID(),attemptId:a.id,workflowId:a.workflowId,taskId:a.taskId,action,content,createdAt:new Date().toISOString()};
  this.store('scheduler_reports',r.id,r);return r;
 }
 declareIntent(a:Attempt,raw:unknown){
  if(a.status!=='RUNNING'||!a.taskId)throw Error('Active task attempt required');
  const p=object(raw),prior=this.intent(a);
  const task=this.domain.get<Task>('task',a.taskId);
  const added=this.validateIntent(task,{writes:p.writes??[],resources:p.resources??[]},{writes:[],resources:[]});
  const profile=this.project.getProfile(a.profileId);
  if(added.writes.length&&(!isWriting(a)||!['development','devops'].includes(profile.role)))throw Error('Non-writing attempt cannot reserve source writes');
  const next:Intent={...prior,writes:[...new Map([...prior.writes,...added.writes].map(w=>[w.repoId+':'+normalizePath(w.path),w])).values()],resources:[...new Set([...prior.resources,...added.resources])]};
  const inReview=this.reviewed(task,added.writes).map(c=>({attemptId:'review of task '+c.taskId,subject:c.subject}));
  const conflicts=inReview.length?inReview:this.reservations.acquire({attemptId:a.id,...next});
  if(conflicts.length)return {acquired:false,conflicts};
  this.store('scheduler_intents',a.id,next);
  return {acquired:true,intent:next};
 }
 requestAssistance(a:Attempt,raw:unknown):Attempt {
  if(a.status!=='RUNNING'||!isWriting(a)||!a.taskId)throw Error('Active implementation/assistance required');
  const p=object(raw),task=this.domain.get<Task>('task',a.taskId),helper=str(p.profileId,'profileId');
  for(const t of [task,...(task.parentId?[this.domain.get<Task>('task',task.parentId)]:[])])if(this.reviewer(t)&&!this.reviewer(t,helper))throw Error('Profile '+helper+' is the last one that can still review this task independently; request another specialist');
  return this.queue({workflowId:a.workflowId,taskId:a.taskId,profileId:str(p.profileId,'profileId'),kind:'assistance',requesterAttemptId:a.id,intent:{writes:p.writes??[],resources:p.resources??[],context:p.context,desiredResult:str(p.desiredResult,'desiredResult')}});
 }
 issue(a:Attempt,raw:unknown):SemanticIssue{
  const p=object(raw),category=str(p.category,'category'),description=str(p.description,'description');
  const existing=this.issues().find(i=>i.workflowId===a.workflowId&&i.taskId===a.taskId&&i.category===category&&i.status!=='RESOLVED'&&i.description===description);
  if(existing){if(existing.source!==a.id){existing.source=a.id;this.store('scheduler_issues',existing.id,existing);}return existing;}
  const i:SemanticIssue={id:randomUUID(),source:a.id,workflowId:a.workflowId,taskId:a.taskId,category,description,status:'PENDING',tries:0};
  this.store('scheduler_issues',i.id,i);return i;
 }
 private currentHelpers(requesterId:string,attempts:Attempt[]):Attempt[]{
  const superseded=new Set(attempts.map(a=>(a.details as Obj|undefined)?.continuationOf).filter(x=>typeof x==='string'));
  return attempts.filter(a=>a.requesterAttemptId===requesterId&&!superseded.has(a.id));
 }
 private resumeHelpers(w:Workflow){
  const attempts=this.domain.list<Attempt>('attempt',{workflowId:w.id});
  for(const a of attempts.filter(a=>a.kind==='assistance'&&a.status==='CANCELLED'&&a.taskId&&['Yielded for specialist','Owner decision wait','External operation wait','Runtime stop'].includes(a.reason??''))){
   if(attempts.some(x=>(x.details as Obj|undefined)?.continuationOf===a.id))continue;
   const task=this.domain.get<Task>('task',a.taskId!);if(task.status!=='IN_PROGRESS'||this.domain.eligibility(task.id).reasons.some(r=>['OWNER_DECISION','DEPENDENCY','WORKFLOW_NOT_ACTIVE','PARENT_TERMINAL'].includes(r.code)))continue;
   const children=this.currentHelpers(a.id,attempts);
   if(children.some(active)||a.reason==='Yielded for specialist'&&(!children.length||children.some(c=>c.status!=='SUCCEEDED'||!this.reports(c.id).some(r=>r.action==='report_assistance_result'))))continue;
   const continuation=this.reports(a.id).findLast(r=>r.action==='report_continuation');
   const context={prior:continuation?.content??{reason:a.reason,outstanding:'Resume work from actual source state'},assistance:children.flatMap(c=>this.reports(c.id).filter(r=>r.action==='report_assistance_result')),decisions:this.domain.execute('decision.list',{workflowId:w.id})};
   try{this.queue({workflowId:w.id,taskId:a.taskId,profileId:a.profileId,kind:'assistance',requesterAttemptId:a.requesterAttemptId,details:{continuationOf:a.id,resumeAttemptId:a.id},intent:{...this.intent(a),continuation:context}});}catch{/* visible through scheduler status; owner can reconfigure profile */}
  }
 }
 /** The run ended with a submission that the engine applied. */
 private hasResult(a:Attempt,t:Task){return this.domain.list<Submission>('submission',{taskId:t.id}).some(s=>s.createdAt>=(a.endedAt??''));}
 /** Something that this run waited for has arrived: an owner's answer or a resolved issue that it had reported. */
 private answered(a:Attempt,t:Task){
  if(this.blockingIssues(t).length)return false;
  return this.issues().some(i=>i.source===a.id&&i.status==='RESOLVED')||
   this.domain.list<Decision>('decision',{workflowId:t.workflowId}).some(d=>d.status==='ANSWERED'&&d.createdAt>=(a.startedAt??'')&&d.createdAt<=(a.endedAt??'')&&(!d.taskId||d.taskId===t.id||d.taskId===t.parentId));
 }
 /** An assembled result was sent back and no subtask changed since: reviewing the same result again cannot help. */
 private unchangedResult(t:Task,kids:Task[]):boolean{
  const last=this.domain.list<Submission>('submission',{taskId:t.id}).at(-1);
  if(!last||JSON.stringify(last.contributorSubmissions)!==JSON.stringify(kids.map(k=>k.submissionId)))return false;
  const events=(this.domain.execute('event.list',{workflowId:t.workflowId,taskId:t.id}) as {name:string}[]).map(e=>e.name),since=events.slice(events.lastIndexOf('task.submitted')+1);
  return since.includes('task.reopened')&&!since.some(n=>['task.edited','task.configurationRevalidated','task.revalidated','task.invalidated'].includes(n));
 }
 /** The enabled profile that checks this task: it must not have worked on it. `also` is a profile that is about to. */
 private reviewer(t:Task,also?:string){
  const used=new Set(this.domain.list<Attempt>('attempt',{workflowId:t.workflowId}).filter(a=>a.taskId&&isWriting(a)&&(a.startedAt||active(a))&&(a.taskId===t.id||this.domain.get<Task>('task',a.taskId).parentId===t.id)).map(a=>a.profileId));
  if(also)used.add(also);
  const free=this.project.listProfiles().filter(p=>p.enabled&&!used.has(p.id));
  return free.find(p=>p.role===(t.requiresReview?'code-review':'test-qa'))??(t.requiresReview?undefined:free.find(p=>p.role==='code-review'));
 }
 /** Verifications of the current submission. One that only the stop of the runtime ended does not count: it is started again. */
 private verifications(t:Task,attempts=this.domain.list<Attempt>('attempt',{taskId:t.id})){
  return attempts.filter(a=>a.kind==='verification'&&a.submissionId===t.submissionId&&!(a.status==='CANCELLED'&&a.reason==='Runtime stop'));
 }
 /** Queue only unresolved semantic work and first eligible primary attempts. Explicit retries are separate. */
 schedule():Attempt[]{
  for(const w of this.domain.list<Workflow>('workflow').filter(x=>x.status==='ACTIVE')){
   this.resumeHelpers(w);
   // A decomposed parent is assembled deterministically; no duplicate coding session.
   for(const t of this.domain.list<Task>('task',{workflowId:w.id}).filter(t=>t.executionMode==='DECOMPOSED'&&t.status==='IN_PROGRESS')){
    const kids=this.domain.list<Task>('task',{workflowId:w.id}).filter(c=>c.parentId===t.id&&c.approved);
    if(kids.length&&kids.every(c=>c.status==='COMPLETED')&&!this.blockingIssues(t).length&&!this.unchangedResult(t,kids)){try{this.domain.execute('task.submit',{id:t.id,outcome:'Assembled accepted subtasks',evidence:kids.map(c=>({id:c.id,submissionId:c.submissionId}))});}catch{/* task stays pending with existing reason */}}
   }
   for(const t of this.domain.list<Task>('task',{workflowId:w.id}).filter(t=>t.status==='IN_REVIEW'&&t.submissionId)){
    const sub=this.domain.get<Submission>('submission',t.submissionId!);
    if((t.scope.writes.length||t.requiredDelivery)&&!sub.candidateDigest)continue;
    const checks=this.domain.list<Check>('check',{taskId:t.id}).filter(c=>c.submissionId===sub.id);
    const review=this.domain.list<Review>('review',{taskId:t.id}).filter(r=>r.submissionId===sub.id).at(-1);
    if(t.acceptanceCriteria.every(c=>checks.filter(x=>x.criterionId===c.id).at(-1)?.result==='PASS')&&(!t.requiresReview||review?.result==='PASS'))continue;
    if(this.verifications(t).length)continue;
    const chosen=this.reviewer(t);
    if(chosen&&!this.blockingIssues(t).length)try{this.queue({workflowId:w.id,taskId:t.id,profileId:chosen.id,kind:'verification'});}catch{/* status remains actionable */}
   }
   for(const t of this.domain.list<Task>('task',{workflowId:w.id})){
    if(this.domain.eligibility(t.id).state!=='READY')continue;
    const attempts=this.domain.list<Attempt>('attempt',{taskId:t.id});
    const previous=attempts.filter(a=>a.kind==='implementation').at(-1);
    const events=this.domain.execute('event.list',{workflowId:w.id,taskId:t.id}) as {id:string;name:string;createdAt:string}[];
    const correction=events.findLast(e=>['task.reopened','task.revalidated','task.invalidated','task.configurationRevalidated'].includes(e.name));
    const helpers=previous?this.currentHelpers(previous.id,attempts):[];
    const continuation=previous&&this.reports(previous.id).findLast(r=>r.action==='report_continuation');
    const assistanceDone=previous&&previous.status!=='FAILED'&&continuation&&helpers.length>0&&helpers.every(a=>a.status==='SUCCEEDED'&&this.reports(a.id).some(r=>r.action==='report_assistance_result'));
    const resumeEvent=previous&&this.domain.list<{id:string;createdAt:string;updatedAt:string;name:string}>('event',{workflowId:w.id}).findLast(e=>e.name==='workflow.resume'&&e.createdAt>=(previous.endedAt??''));
    // A run may also end by itself while it waits. It continues once what it waited for is there, but never without such a reason.
    const unfinished=previous?.status==='SUCCEEDED'&&!this.hasResult(previous,t);
    const continuationNeeded=previous&&(unfinished&&(assistanceDone||this.answered(previous,t))||previous.status==='CANCELLED'&&(assistanceDone||previous.reason==='Owner decision wait'||previous.reason==='External operation wait'||previous.reason==='Runtime stop'||(previous.reason==='Operator interruption'&&resumeEvent)));
    const trigger=continuationNeeded?'continuation:'+previous.id:correction?.id;
    if(previous&&(!trigger||attempts.some(a=>(a.details as Obj|undefined)?.triggerId===trigger)))continue;
    if(helpers.some(active))continue;
    const context=continuationNeeded?{prior:continuation?.content??{outstanding:'Recover from actual source state and prior evidence',reason:previous.reason},assistance:helpers.flatMap(a=>this.reports(a.id).filter(r=>r.action==='report_assistance_result')),decisions:this.domain.execute('decision.list',{workflowId:w.id}),resolvedIssues:this.issues().filter(i=>i.source===previous.id&&i.status==='RESOLVED').map(({category,description,resolution})=>({category,description,resolution}))}:undefined;
    try{this.queue({workflowId:w.id,taskId:t.id,profileId:t.primaryAgent,kind:'implementation',details:{triggerId:trigger,...(continuationNeeded?{resumeAttemptId:previous.id}:{})},intent:context?{continuation:context}:undefined});}catch{/* visible through taskWaiting */}
   }
   for(const i of this.issues().filter(x=>x.workflowId===w.id&&x.status==='PENDING'&&!x.attemptId&&!this.withdrawn(x))){
    const profile=this.project.listProfiles().find(p=>p.enabled&&p.role==='coordinator');
    if(!profile){i.status='BLOCKED';i.reason='No enabled coordinator profile';this.store('scheduler_issues',i.id,i);continue;}
    const a=this.queue({workflowId:w.id,taskId:i.taskId,profileId:profile.id,kind:'coordination'});
    i.attemptId=a.id;i.tries++;this.store('scheduler_issues',i.id,i);
   }
  }
  return this.admit();
 }
 resolveIssue(a:Attempt,raw:unknown){
  const p=object(raw),i=this.read<SemanticIssue>('scheduler_issues',str(p.id,'id'));
  if(!i||i.attemptId!==a.id||a.kind!=='coordination'||a.status!=='RUNNING'||i.status!=='PENDING')throw Error('Not assigned pending issue');
  i.resolution=str(p.resolution,'resolution');i.status='RESOLVED';this.store('scheduler_issues',i.id,i);return i;
 }
 private canRetryIssue(i:SemanticIssue){
  const profile=this.project.listProfiles().find(p=>p.enabled&&p.role==='coordinator');
  return i.status==='BLOCKED'&&!!profile&&i.tries<1+Math.min(profile.limits.maxRetries,this.project.get().execution.maxRetries);
 }
 /** The owner answers what the coordinator could not; the affected work continues with this answer. */
 private settleIssue(id:string,resolution:string){
  const i=this.read<SemanticIssue>('scheduler_issues',id);
  if(!i||i.status==='RESOLVED')throw Error('Open issue required');
  if(i.status==='PENDING'&&i.attemptId&&active(this.domain.get<Attempt>('attempt',i.attemptId)))throw Error('The coordinator is working on this issue; wait for its result or stop its run first');
  i.resolution=resolution;i.status='RESOLVED';i.resolvedBy='owner';delete i.reason;this.store('scheduler_issues',i.id,i);return i;
 }
 retryIssue(id:string,reason:string){
  const i=this.read<SemanticIssue>('scheduler_issues',id);
  if(!i||i.status!=='BLOCKED')throw Error('Blocked issue required');
  if(!this.canRetryIssue(i))throw Error('Coordinator retry limit reached; operator resolution required');
  i.reason=str(reason,'retry reason');i.status='PENDING';delete i.attemptId;this.store('scheduler_issues',i.id,i);return i;
 }
 /** Every required check and the review have passed for the current submission. */
 private verified(t:Task):boolean{
  const checks=this.domain.list<Check>('check',{taskId:t.id}).filter(c=>c.submissionId===t.submissionId);
  const review=this.domain.list<Review>('review',{taskId:t.id}).filter(r=>r.submissionId===t.submissionId).at(-1);
  return t.acceptanceCriteria.every(c=>checks.filter(x=>x.criterionId===c.id).at(-1)?.result==='PASS')&&(!t.requiresReview||review?.result==='PASS');
 }
 /** What a submitted task waits for. */
 private reviewStage(t:Task):string{
  if((t.scope.writes.length||t.requiredDelivery)&&!this.domain.get<Submission>('submission',t.submissionId!).candidateDigest)return 'CANDIDATE_PENDING';
  if(!this.verified(t))return 'AWAITING_VERIFICATION';
  return t.humanAcceptance&&t.ownerAcceptedSubmissionId!==t.submissionId?'OWNER_ACCEPTANCE':'DELIVERY_PENDING';
 }
 /** The one verification of a submission has ended without the required checks or review: nothing else will continue it. */
 private incompleteVerification(t:Task,attempts:Attempt[]):string|undefined{
  if(t.status!=='IN_REVIEW'||!t.submissionId)return;
  const verification=this.verifications(t,attempts);
  if(!verification.length||verification.some(active))return;
  if(this.verified(t))return;
  const refused=this.reports(verification.at(-1)!.id).findLast(r=>r.action==='result.blocked')?.content.message;
  return (refused?String(refused)+'. ':'')+'Verification ended without the required result; run it again or request a targeted correction';
 }
 taskWaiting(t:Task){
  const eligibility=this.domain.eligibility(t.id);
  if(eligibility.state==='TERMINAL')return eligibility;
  const attempts=this.domain.list<Attempt>('attempt',{taskId:t.id});
  const queued=attempts.filter(a=>a.status==='QUEUED');
  const blockers=this.taskBlockers?.(t)??[],stopped=blockers.some(r=>r.code.startsWith('DELIVERY_')||r.code==='UNEXPECTED_CHANGES');
  // A stopped capture or delivery explains itself; "waits for the review" would be wrong beside it.
  const own=eligibility.reasons.flatMap(r=>r.code!=='AWAITING_VERIFICATION'?[r]:stopped||!t.submissionId?[]:[{code:this.reviewStage(t)}]);
  // The task and its queued run can wait for the same thing; it is named once.
  const reasons:Waiting[]=[...own,...queued.flatMap(a=>this.waiting(a)),...blockers].filter((r,i,all)=>all.findIndex(x=>x.code===r.code&&x.detail===r.detail)===i);
  if(t.executionMode==='DECOMPOSED'&&t.status==='IN_PROGRESS'){
   const kids=this.domain.list<Task>('task',{workflowId:t.workflowId}).filter(c=>c.parentId===t.id&&c.approved);
   if(kids.length&&kids.every(c=>c.status==='COMPLETED')&&this.unchangedResult(t,kids))reasons.push({code:'SUBTASK_CORRECTION_REQUIRED'});
  }
  for(const issue of this.blockingIssues(t))reasons.push({code:'SEMANTIC_ISSUE',detail:issue.id});
  const incomplete=this.incompleteVerification(t,attempts);if(incomplete)reasons.push({code:'VERIFICATION_INCOMPLETE',detail:incomplete});
  if(own.some(r=>r.code==='AWAITING_VERIFICATION')&&!this.verifications(t,attempts).length&&!this.reviewer(t))reasons.push({code:'NO_INDEPENDENT_REVIEWER'});
  if(eligibility.state==='READY'){
   try {this.project.snapshotProfile(t.primaryAgent);}catch(e){reasons.push({code:'PROFILE_UNAVAILABLE',detail:String(e)});}
   if(attempts.some(a=>a.kind==='implementation')&&!attempts.some(a=>a.kind==='implementation'&&active(a)))reasons.push({code:'CONTINUATION_REQUIRED',detail:'Prior attempt settled without submission or re-admission'});
  }
  return {...eligibility,state:reasons.some(r=>r.code==='PROFILE_UNAVAILABLE'||r.code==='VERIFICATION_INCOMPLETE'||r.code==='CONTINUATION_REQUIRED'||r.code==='SUBTASK_CORRECTION_REQUIRED'||r.code==='DELIVERY_BLOCKED'||r.code==='UNEXPECTED_CHANGES'||r.code==='NO_INDEPENDENT_REVIEWER'||r.code==='HOST_WORK_NOT_AUTHORIZED'||r.code==='SEMANTIC_ISSUE'||r.code==='CLAUDE_NOT_AVAILABLE'||r.code==='DOCKER_RUNNER_NOT_AVAILABLE'||r.code==='EXTERNAL_UNKNOWN'||r.code==='EXTERNAL_FAILED')?'BLOCKED':(eligibility.state==='READY'&&reasons.length||reasons.some(r=>r.code==='EXTERNAL_WAIT')&&!attempts.some(a=>a.status==='RUNNING'))?'WAITING':eligibility.state,reasons};
 }
 dispatch(command:string,raw:unknown={}):unknown{
  const p=object(raw);
  switch(command){
   case 'scheduler.queue':return this.queue(p);
   case 'scheduler.cancelQueued':{const id=str(p.id,'attempt id');if(this.domain.get<Attempt>('attempt',id).status!=='QUEUED')throw Error('Only a queued attempt can be cancelled without process settlement');return this.settle(id,'CANCELLED',str(p.reason,'reason'));}
   case 'scheduler.status':return {attempts:this.domain.list<Attempt>('attempt').filter(a=>a.status==='QUEUED').map(a=>({id:a.id,reasons:this.waiting(a)})),tasks:this.domain.list<Task>('task').map(t=>this.taskWaiting(t)),reservations:this.reservations.list(),issues:this.issues().map(i=>({...i,retryable:this.canRetryIssue(i)}))};
   case 'scheduler.reports':return this.reports(typeof p.attemptId==='string'?p.attemptId:undefined).filter(r=>p.taskId===undefined||r.taskId===p.taskId);
   case 'scheduler.retryAttempt':{
    const previous=this.domain.get<Attempt>('attempt',str(p.id,'attempt id'));
    const reason=str(p.reason,'retry reason');
    // A run can also end normally without a result; then it is the last one and its task is still open.
    const ended=previous.status==='SUCCEEDED'&&previous.kind==='implementation'&&!!previous.taskId&&this.domain.list<Attempt>('attempt',{taskId:previous.taskId}).findLast(a=>a.kind==='implementation')?.id===previous.id;
    if(!ended&&!['FAILED','CANCELLED'].includes(previous.status)||!previous.taskId||!['implementation','verification','assistance'].includes(previous.kind))throw Error('Retry requires settled failed/cancelled task attempt; use workflow or issue controls for other attempts');
    const task=this.domain.get<Task>('task',previous.taskId),w=this.domain.get<Workflow>('workflow',previous.workflowId);
    if(w.status!=='ACTIVE')throw Error('Resume the workflow before retrying');
    const history=this.domain.list<Attempt>('attempt',{taskId:task.id});
    if(history.some(a=>['QUEUED','RUNNING'].includes(a.status)&&a.kind===previous.kind&&a.profileId===previous.profileId))throw Error('Matching attempt already queued or running');
    if(previous.kind==='implementation'&&this.domain.eligibility(task.id).state!=='READY')throw Error('Task is not ready; resolve its current blockers');
    if(previous.kind==='implementation'&&this.currentHelpers(previous.id,history).some(active))throw Error('Settle active assistance before retrying its requester');
    if(previous.kind==='verification'&&(task.status!=='IN_REVIEW'||previous.submissionId!==task.submissionId))throw Error('Verification candidate changed; use current review');
    if(previous.kind==='assistance'){
     const requester=previous.requesterAttemptId?this.domain.get<Attempt>('attempt',previous.requesterAttemptId):undefined;
     if(task.status!=='IN_PROGRESS'||!requester||!(requester.status==='RUNNING'||requester.status==='CANCELLED'&&requester.reason==='Yielded for specialist'))throw Error('Assistance requester is neither active nor yielded for specialist; resolve specialist continuation through the task');
     if(history.some(a=>(a.details as Obj|undefined)?.continuationOf===previous.id))throw Error('Assistance already has a continuation; retry the latest settled attempt');
    }
    const context={reason,priorAttemptId:previous.id,prior:this.reports(previous.id),instruction:'Continue only current authorized scope from actual source and evidence'};
    return this.queue({workflowId:w.id,taskId:task.id,profileId:previous.profileId,kind:previous.kind,requesterAttemptId:previous.requesterAttemptId,details:{resumeAttemptId:previous.id,retryOf:previous.id,triggerId:'manual:'+previous.id,...(previous.kind==='assistance'?{continuationOf:previous.id}:{}),context},intent:{...this.intent(previous),continuation:context}});
   }
   case 'scheduler.resolveIssue':return this.settleIssue(str(p.id,'id'),str(p.resolution,'resolution'));
   case 'scheduler.retryIssue':return this.retryIssue(str(p.id,'id'),str(p.reason,'reason'));
   default:throw Error('Unknown scheduler command');
  }
 }
}
