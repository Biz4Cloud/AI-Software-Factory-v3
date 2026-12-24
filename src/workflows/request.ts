import { randomUUID } from 'node:crypto';
import { Domain, type Attempt, type Task, type Workflow } from '../domain/index.js';
import { Scheduler } from '../engine/scheduler.js';

type Obj = Record<string, unknown>;
type Conversation = {id:string;createdAt:string;updatedAt:string;workflowId:string;role:'OWNER'|'AGENT';content:string;evidence?:unknown};
const obj=(v:unknown):Obj=>{if(!v||typeof v!=='object'||Array.isArray(v))throw Error('Expected object');return v as Obj;};
const text=(v:unknown,name:string):string=>{if(typeof v!=='string'||!v.trim())throw Error(name+' is required');return v.trim();};
const strings=(v:unknown,name:string):string[]=>{if(v===undefined)return [];if(!Array.isArray(v))throw Error(name+' must be a string array');return v.map(x=>text(x,name));};
const live=(a:Attempt)=>a.status==='QUEUED'||a.status==='RUNNING';
const open=(w:Workflow)=>!['COMPLETED','CANCELLED'].includes(w.status);
const optional=(v:unknown,name:string)=>v===undefined?undefined:text(v,name);
const evidence=(c:Conversation)=>c.evidence&&typeof c.evidence==='object'&&!Array.isArray(c.evidence)?c.evidence as Obj:{};
export interface RequestProposal {solution:string;expectedOutcome:string;constraints:string[];rejectedAlternatives:string[];risks:string[];tasks:Obj[]}

/** Owner-facing Work Request orchestration. All task execution is delegated to the shared Domain/Scheduler. */
/** The owner's last word was an authorization. If its tasks are cancelled, the owner decides what happens next; nothing starts by itself. */
const authorized=(direction?:Conversation)=>!!direction&&evidence(direction).kind==='authorization';
export class WorkRequests {
 constructor(readonly domain:Domain,readonly scheduler:Scheduler){}
 private atomic<T>(fn:()=>T):T{
  const db=this.domain.db;
  if(db.isTransaction)return fn();
  db.exec('BEGIN IMMEDIATE');try{const value=fn();db.exec('COMMIT');return value;}catch(e){db.exec('ROLLBACK');throw e;}
 }
 private request(id:string,mutable=false):Workflow{
  const w=this.domain.get<Workflow>('workflow',id);
  if(w.type!=='REQUEST')throw Error('Expected a Work Request');
  if(mutable&&!open(w))throw Error('Historical request; create a follow-up Work Request');
  return w;
 }
 private conversation(id:string){return this.domain.list<Conversation>('conversation',{workflowId:id});}
 private direction(id:string){return this.conversation(id).filter(c=>c.role==='OWNER').at(-1);}
 private tasks(id:string){return this.domain.list<Task>('task',{workflowId:id});}
 private attempts(id:string){return this.domain.list<Attempt>('attempt',{workflowId:id});}
 private investigations(id:string){return this.attempts(id).filter(a=>a.kind==='investigation');}
 private reports(id:string){return this.scheduler.reports().filter(r=>r.workflowId===id);}
 private profile(id?:string){
  const profiles=this.scheduler.project.listProfiles().filter(p=>p.enabled&&['development','devops','planning','test-qa','security-review'].includes(p.role));
  const p=id?profiles.find(x=>x.id===id):profiles.find(x=>x.role==='development')??profiles[0];
  if(!p)throw Error('Configure an enabled investigation-capable profile');return p.id;
 }
 private proposal(v:unknown):RequestProposal{
  const p=obj(v),config=this.scheduler.project.get();if(!Array.isArray(p.tasks)||!p.tasks.length)throw Error('Agreed solution needs one or more executable tasks');
  const tasks=p.tasks.map(v=>{
   const t=obj(v);if(t.parentId||t.phaseId||t.executionMode!=='DIRECT')throw Error('Work Request solution tasks must be direct top-level tasks; use shared task decomposition when needed');
   const profile=this.scheduler.project.snapshotProfile(text(t.primaryAgent,'primaryAgent'));
   if(!['development','devops'].includes(profile.role))throw Error('Task requires an enabled implementation profile');
   if(profile.executionContext==='host'&&(!config.policy.allowHostWork||t.hostWorkAuthorized!==true))throw Error('Task has unauthorized host-native execution');
   for(const id of strings(t.contributingAgents,'contributingAgents')){const p=this.scheduler.project.snapshotProfile(id);if(!['development','devops','code-review','test-qa','security-review'].includes(p.role))throw Error('Invalid contributing profile: '+id);}
   const scope=obj(t.scope);if(scope.writes!==undefined&&!Array.isArray(scope.writes))throw Error('scope.writes must be an array');
   for(const value of (scope.writes??[]) as unknown[]){const write=obj(value);if(!config.repositories.some(r=>r.id===write.repoId&&r.kind==='project'&&!!r.baseline))throw Error('Unknown or reference-only write repository, or missing approved baseline');}
   const reviewer=!!t.requiresReview||!!t.requiredDelivery||!!((scope.writes as unknown[]|undefined)?.length);
   const reviews=config.profiles.filter(p=>p.enabled&&(p.role==='code-review'||!reviewer&&p.role==='test-qa')),involved=[profile.id,...strings(t.contributingAgents,'contributingAgents')];
   if(!reviews.length)throw Error('Configure an enabled '+(reviewer?'Code Review':'verification')+' profile');
   if(reviews.every(p=>involved.includes(p.id)))throw Error('Task has no independent reviewer: every enabled '+(reviewer?'Code Review':'verification')+' profile may also help with it. Remove one from the contributing agents or enable another');
   return t;
  });
  return {solution:text(p.solution,'solution'),expectedOutcome:text(p.expectedOutcome,'expectedOutcome'),constraints:strings(p.constraints,'constraints'),rejectedAlternatives:strings(p.rejectedAlternatives,'rejectedAlternatives'),risks:strings(p.risks,'risks'),tasks};
 }
 private createTasks(workflowId:string,approved:RequestProposal){
  const requireAcceptance=this.scheduler.project.get().policy.requireOwnerAcceptance;
  const definitions=approved.tasks.map(t=>({...t,id:optional(t.id,'task id')??randomUUID(),workflowId,phaseId:undefined,parentId:undefined,...(requireAcceptance?{humanAcceptance:true}:{})}));
  if(new Set(definitions.map(t=>t.id)).size!==definitions.length)throw Error('Duplicate solution task ID');
  for(const t of definitions)if(strings((t as Obj).dependencies,'dependencies').some(dep=>!definitions.some(x=>x.id===dep)))throw Error('Solution dependencies must be included in the authorized request');
  const remaining=[...definitions];
  while(remaining.length){
   const index=remaining.findIndex(t=>strings((t as Obj).dependencies,'dependencies').every(dep=>!remaining.some(x=>x.id===dep)));
   if(index<0)throw Error('Solution tasks contain dependency cycle');
   const [t]=remaining.splice(index,1);this.domain.execute('task.create',t);
  }
  return definitions;
 }
 /** Dry run of request.authorize: throws the reason a proposal could not be authorized and always leaves the request unchanged. */
 checkProposal(workflowId:string,proposal:unknown):void{
  const checked=this.proposal(proposal);
  this.domain.db.exec('BEGIN IMMEDIATE');
  try{this.createTasks(workflowId,checked);}finally{this.domain.db.exec('ROLLBACK');}
 }
 private queue(id:string,profileId?:string,repeat=false):Attempt|undefined{
  const w=this.request(id,true);if(w.status!=='ACTIVE'||this.tasks(id).some(t=>t.approved))return;
  const previous=this.investigations(id);if(this.attempts(id).some(live))return;
  const direction=this.direction(id);const directionId=direction?.id;
  if(!repeat&&authorized(direction))return;
  if(!repeat&&previous.some(a=>(a.details as Obj|undefined)?.directionId===directionId))return;
  const reports=this.reports(id).filter(r=>['report_progress','propose_work'].includes(r.action));
  const context={instruction:'Investigate read-only. Preserve evidence, facts, hypotheses, alternatives and owner direction. Do not change source. Report findings using report_progress. When proposing a correction, use propose_work with proposal {solution, expectedOutcome, constraints, rejectedAlternatives, risks, tasks:[{id,title,description,scope:{writes:[{repoId,path}],resources:[]},deliverables,acceptanceCriteria:[{id,description}],dependencies,executionMode:DIRECT,primaryAgent,contributingAgents,references,outOfScope,reviewRequirements,humanAcceptance,hostWorkAuthorized}]}. executionMode is DIRECT; humanAcceptance and hostWorkAuthorized are booleans; primaryAgent and contributingAgents are profile ids. An invalid proposal is refused with its reason: correct it and submit again. A proposal is not implementation authority. Do not create tasks or request implementation authorization through another mechanism.',request:w.description,conversation:this.conversation(id),priorFindings:reports,ownerDecisions:this.domain.execute('decision.list',{workflowId:id})};
  const chosen=this.profile(profileId??(direction?optional(evidence(direction).profileId,'profileId'):undefined));
  return this.scheduler.queue({workflowId:id,kind:'investigation',profileId:chosen,details:{directionId,context},intent:{writes:[],resources:[],context}});
 }
 /** Called from the engine tick: a redirection received during a running investigation is reviewed once that attempt settles. */
 advance():void{
  for(const w of this.domain.list<Workflow>('workflow').filter(w=>w.type==='REQUEST'&&w.status==='ACTIVE')){
   try{this.atomic(()=>this.queue(w.id));}catch{/* unavailable profile remains visible via request view; owner may select a profile */}
  }
 }
 get(id:string){
  const workflow=this.request(id),conversation=this.conversation(id),attempts=this.attempts(id),tasks=this.tasks(id),reports=this.reports(id);
  const direction=this.direction(id);
  const proposals=reports.filter(r=>r.action==='propose_work').map(r=>{
   const attempt=attempts.find(a=>a.id===r.attemptId);let valid=false;try{this.proposal(r.content.proposal);valid=true;}catch{/* retain malformed suggestions as evidence, not authorizable work */}
   return {...r,authorizable:open(workflow)&&valid&&attempt?.kind==='investigation'&&attempt.status==='SUCCEEDED'&&(attempt.details as Obj|undefined)?.directionId===direction?.id&&!tasks.some(t=>t.approved)&&!attempts.some(live)};
  });
  const pending=open(workflow)&&!tasks.some(t=>t.approved)&&!attempts.some(live)&&!authorized(direction)&&!this.investigations(id).some(a=>(a.details as Obj|undefined)?.directionId===direction?.id);
  let investigationBlocker:string|undefined;
  if(pending){try{this.profile(direction?optional(evidence(direction).profileId,'profileId'):undefined);}catch(e){investigationBlocker=String(e);}}
  return {workflow,conversation,attempts,tasks,reports,proposals,investigationPending:pending,investigationBlocker,decisions:this.domain.execute('decision.list',{workflowId:id}),submissions:tasks.flatMap(t=>({taskId:t.id,submissions:this.domain.execute('submission.list',{taskId:t.id}),checks:this.domain.execute('check.list',{taskId:t.id}),reviews:this.domain.execute('review.list',{taskId:t.id}),delivery:this.domain.execute('delivery.list',{taskId:t.id})}))};
 }
 execute(command:string,raw:unknown={}){
  const p=obj(raw);const id=()=>text(p.id,'id');
  switch(command){
   case 'request.list':return this.domain.list<Workflow>('workflow').filter(w=>w.type==='REQUEST');
   case 'request.get':return this.get(id());
   case 'request.create':return this.atomic(()=>{
    const w=this.domain.execute('workflow.create',{id:p.id,type:'REQUEST',title:text(p.title,'title'),description:text(p.description,'description'),humanAcceptance:p.humanAcceptance}) as Workflow;
    this.domain.execute('workflow.conversation',{id:w.id,role:'OWNER',content:w.description,evidence:{kind:'intake'}});
    return this.get(w.id);
   });
   case 'request.start':return this.atomic(()=>{
    const w=this.request(id(),true);const hasTasks=this.tasks(w.id).some(t=>t.approved);
    const direction=this.direction(w.id);const profile=hasTasks?undefined:this.profile(optional(p.profileId,'profileId')??(direction?optional(evidence(direction).profileId,'profileId'):undefined));
    this.domain.execute(w.status==='PAUSED'?'workflow.resume':'workflow.start',{id:w.id});
    if(!hasTasks){const previous=this.investigations(w.id).at(-1);this.queue(w.id,profile,w.status==='PAUSED'&&previous?.status==='CANCELLED');}
    return this.get(w.id);
   });
   case 'request.discuss':return this.atomic(()=>{
    const w=this.request(id(),true);
    const profileId=optional(p.profileId,'profileId');if(profileId)this.profile(profileId);
    this.domain.execute('workflow.conversation',{id:w.id,role:'OWNER',content:text(p.content,'content'),evidence:{kind:'direction',rejectedAlternatives:strings(p.rejectedAlternatives,'rejectedAlternatives'),profileId}});
    if(w.status==='ACTIVE'&&!this.get(w.id).investigationBlocker)this.queue(w.id,profileId);
    return this.get(w.id);
   });
   case 'request.investigate':return this.atomic(()=>{
    const w=this.request(id(),true);if(w.status!=='ACTIVE')throw Error('Start/resume request after settling other work');
    if(this.tasks(w.id).some(t=>t.approved))throw Error('Implementation already authorized; use shared tasks');
    if(this.attempts(w.id).some(live))throw Error('Settle current investigation before starting another');
    this.queue(w.id,optional(p.profileId,'profileId'),true);return this.get(w.id);
   });
   case 'request.authorize':return this.atomic(()=>{
    const w=this.request(id(),true);
    if(this.attempts(w.id).some(live))throw Error('Settle investigation before authorizing implementation');
    if(this.tasks(w.id).some(t=>t.approved))throw Error('Implementation already authorized; amend only affected tasks using shared owner operations');
    if(p.start!==undefined&&typeof p.start!=='boolean')throw Error('start must be boolean');
    if(p.start===false&&w.status==='ACTIVE')throw Error('Pause the active request before approving without starting');
    let proposal:RequestProposal;let proposalId:string|undefined;
    if(p.proposalId!==undefined){
     proposalId=text(p.proposalId,'proposalId');if(p.proposal!==undefined)throw Error('Authorize exact proposal; do not override it');
     const found=this.get(w.id).proposals.find(r=>r.id===proposalId);
     if(!found?.authorizable)throw Error('Selected proposal is stale, invalid, or investigation is not settled');
     proposal=this.proposal(found.content.proposal);
    }else{
     // This is a separate explicit owner action, never inferred from conversation content.
     proposal=this.proposal(p.proposal);
    }
    const rejected=[...new Set([...proposal.rejectedAlternatives,...this.conversation(w.id).flatMap(c=>strings(evidence(c).rejectedAlternatives,'rejectedAlternatives'))])];
    const approved={...proposal,rejectedAlternatives:rejected};
    const definitions=this.createTasks(w.id,approved);
    this.domain.execute('workflow.conversation',{id:w.id,role:'OWNER',content:'Implementation explicitly authorized: '+approved.solution,evidence:{kind:'authorization',proposalId,proposal:approved,taskIds:definitions.map(t=>t.id)}});
    this.domain.execute('workflow.approve',{id:w.id,taskIds:definitions.map(t=>t.id),authorization:{proposalId,solution:approved.solution,expectedOutcome:approved.expectedOutcome,constraints:approved.constraints,rejectedAlternatives:rejected},start:p.start??true});
    return this.get(w.id);
   });
   case 'request.close':return this.atomic(()=>{
    this.request(id(),true);this.domain.execute('workflow.close',{id:id(),findings:text(p.findings,'findings'),ownerAccepted:p.ownerAccepted});return this.get(id());
   });
   default:throw Error('Unknown Work Request command');
  }
 }
}
