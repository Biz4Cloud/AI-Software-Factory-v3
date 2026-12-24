import type { Domain, Attempt, Task, Workflow, Phase } from '../domain/index.js';
import type { ProjectConfigStore } from '../project/config.js';
import type { Scheduler } from '../engine/scheduler.js';

type Obj=Record<string,unknown>;
interface PlanSource { sourceRef:string; source?:string }
const object=(v:unknown):Obj=>{if(!v||typeof v!=='object'||Array.isArray(v))throw Error('Expected object');return v as Obj;};
const string=(v:unknown,k:string):string=>{if(typeof v!=='string'||!v.trim())throw Error(k+' is required');return v;};
const items=(v:unknown,k:string):Obj[]=>{if(v===undefined)return [];if(!Array.isArray(v))throw Error(k+' must be an array');return v.map(object);};
const ids=(v:unknown,k:string):string[]=>{if(!Array.isArray(v))throw Error(k+' must be an array');return v.map(x=>string(x,k));};
const live=(a:Attempt)=>a.status==='QUEUED'||a.status==='RUNNING';

/** Operator-facing plan orchestration; the domain and scheduler still own all execution. */
export class PlanWorkflow {
 constructor(readonly domain:Domain,readonly project:ProjectConfigStore,readonly scheduler:Scheduler){
  domain.db.exec('CREATE TABLE IF NOT EXISTS plan_sources (id TEXT PRIMARY KEY, body TEXT NOT NULL CHECK(json_valid(body)))');
 }
 private plan(id:string):Workflow{
  const w=this.domain.get<Workflow>('workflow',id);
  if(w.type!=='PLAN')throw Error('Expected a Task Plan');
  return w;
 }
 private source(id:string):PlanSource|undefined{
  const row=this.domain.db.prepare('SELECT body FROM plan_sources WHERE id=?').get(id);
  return row?JSON.parse(String(row.body)) as PlanSource:undefined;
 }
 private atomic<T>(fn:()=>T):T{
  this.domain.db.exec('BEGIN IMMEDIATE');
  try{const result=fn();this.domain.db.exec('COMMIT');return result;}
  catch(e){this.domain.db.exec('ROLLBACK');throw e;}
 }
 private tasks(id:string){return this.domain.list<Task>('task',{workflowId:id});}
 private phases(id:string){return this.domain.list<Phase>('phase',{workflowId:id});}
 private planning(id:string){return this.domain.list<Attempt>('attempt',{workflowId:id}).filter(a=>a.kind==='planning');}
 private requirePlanningSettled(id:string){if(this.planning(id).some(live))throw Error('Settle preparation session before applying or approving plan');}
 private proposals(id:string){
  const attempts=new Set(this.planning(id).filter(a=>a.status==='SUCCEEDED').map(a=>a.id));
  return this.scheduler.reports().filter(r=>r.workflowId===id&&attempts.has(r.attemptId)&&r.action==='propose_work');
 }
 private addDefinitions(id:string,proposal:Obj){
  const phases=items(proposal.phases,'phases'),tasks=items(proposal.tasks,'tasks');
  const knownPhases=new Set(this.phases(id).map(p=>p.id)),known=new Set(this.tasks(id).map(t=>t.id));
  for(const p of phases){
   const phaseId=string(p.id,'phase id');
   if(knownPhases.has(phaseId))throw Error('Existing phase cannot be overwritten: '+phaseId);
   this.domain.execute('phase.create',{...p,id:phaseId,workflowId:id});knownPhases.add(phaseId);
  }
  const pending=new Map<string,Obj>();
  for(const t of tasks){
   const taskId=string(t.id,'task id');
   if(known.has(taskId)||pending.has(taskId))throw Error('Duplicate or existing task; use plan.edit to preserve owner choices: '+taskId);
   pending.set(taskId,t);
  }
  // Imported declarations may appear in arbitrary order. Domain validates hierarchy/scope.
  while(pending.size){
   let changed=false;
   for(const [taskId,t] of pending){
    const references=[...(t.dependencies===undefined?[]:ids(t.dependencies,'dependencies')),...(t.parentId===undefined?[]:[string(t.parentId,'parentId')])];
    if(references.some(ref=>!known.has(ref)))continue;
    this.domain.execute('task.create',{...t,id:taskId,workflowId:id,...(!t.parentId&&this.project.get().policy.requireOwnerAcceptance?{humanAcceptance:true}:{})});
    pending.delete(taskId);known.add(taskId);changed=true;
   }
   if(!changed)throw Error('Missing plan references or dependency cycle: '+[...pending.keys()].join(', '));
  }
 }
 /** Dry run of plan.apply: throws the reason a proposal could not be applied and always leaves the draft unchanged. */
 checkProposal(id:string,proposal:unknown):void{
  const known=new Set(this.tasks(id).map(t=>t.id));
  this.domain.db.exec('BEGIN IMMEDIATE');
  try{this.addDefinitions(id,object(proposal));for(const t of this.tasks(id))if(!known.has(t.id))this.validateDraftReferences(t);}
  finally{this.domain.db.exec('ROLLBACK');}
 }
 private selected(id:string,raw:unknown):Task[]{
  const all=this.tasks(id);
  const selected=raw===undefined?all.filter(t=>!t.parentId&&t.status!=='CANCELLED').map(t=>t.id):ids(raw,'taskIds');
  if(!selected.length)throw Error('Select at least one top-level task');
  for(const taskId of selected)if(!all.some(t=>t.id===taskId&&!t.parentId&&t.status!=='CANCELLED'))throw Error('Invalid selected task: '+taskId);
  const scope=new Set(selected);
  return all.filter(t=>t.status!=='CANCELLED'&&(scope.has(t.id)||!!t.parentId&&scope.has(t.parentId)));
 }
 private validateDraftReferences(t:Task){
  const primary=this.project.getProfile(t.primaryAgent);
  if(!['development','devops'].includes(primary.role))throw Error('Invalid primary implementation profile');
  for(const id of t.contributingAgents)if(!['development','devops','code-review','test-qa','security-review'].includes(this.project.getProfile(id).role))throw Error('Invalid contributing profile: '+id);
  if(t.scope.writes.some(w=>!this.project.get().repositories.some(r=>r.id===w.repoId&&r.kind==='project')))throw Error('Invalid write repository');
 }
 private validateSelected(id:string,selected:Task[]){
  const config=this.project.get(),all=this.tasks(id),selectedIds=new Set(selected.map(t=>t.id));
  for(const t of selected){
   for(const dep of t.dependencies){
    const target=all.find(x=>x.id===dep);
    if(!target||target.status==='CANCELLED'||(!target.approved&&!selectedIds.has(dep)))throw Error(t.id+' requires a selected or already approved dependency: '+dep);
   }
   const primary=this.project.snapshotProfile(t.primaryAgent);
   if(!['development','devops'].includes(primary.role))throw Error(t.id+' has an invalid primary implementation profile');
   if(primary.executionContext==='host'&&t.executionMode==='DIRECT'&&(!config.policy.allowHostWork||!t.hostWorkAuthorized))throw Error(t.id+' has unauthorized host-native execution');
   for(const contributor of t.contributingAgents){
    const p=this.project.snapshotProfile(contributor);
    if(!['development','devops','code-review','test-qa','security-review'].includes(p.role))throw Error(t.id+' has an invalid contributing profile: '+contributor);
   }
   if(t.scope.writes.some(w=>!config.repositories.some(r=>r.id===w.repoId&&r.kind==='project'&&!!r.baseline)))throw Error(t.id+' has an invalid write repository or missing approved baseline');
   if(!t.parentId&&config.policy.requireOwnerAcceptance&&!t.humanAcceptance)throw Error(t.id+' requires owner acceptance under project policy; edit definition before approval');
   // Whoever may work on the task or on its subtasks cannot review it independently.
   const involved=new Set([t,...all.filter(c=>c.parentId===t.id&&c.status!=='CANCELLED')].flatMap(x=>[x.primaryAgent,...x.contributingAgents]));
   const reviews=config.profiles.filter(p=>p.enabled&&(p.role==='code-review'||!t.requiresReview&&p.role==='test-qa'));
   if(!reviews.length)throw Error(t.id+' requires an enabled '+(t.requiresReview?'Code Review':'verification')+' profile');
   if(reviews.every(p=>involved.has(p.id)))throw Error(t.id+' has no independent reviewer: every enabled '+(t.requiresReview?'Code Review':'verification')+' profile may also help with it. Remove one from the contributing agents or enable another');
   if(t.executionMode==='DECOMPOSED'&&!selected.some(x=>x.parentId===t.id)&&!all.some(x=>x.parentId===t.id&&x.status!=='CANCELLED'&&x.approved))throw Error(t.id+' requires executable subtasks');
  }
 }
 get(id:string){
  const workflow=this.plan(id);
  return {workflow,source:this.source(id),phases:this.phases(id),tasks:this.tasks(id),planningAttempts:this.planning(id),proposals:this.proposals(id)};
 }
 dispatch(command:string,raw:unknown={}):unknown{
  const p=object(raw),id=()=>string(p.id,'plan id');
  switch(command){
   case 'plan.import': return this.atomic(()=>{
    const sourceRef=string(p.sourceRef,'sourceRef');
    const source=p.source===undefined?undefined:string(p.source,'source');
    if(!source&&!items(p.tasks,'tasks').length)throw Error('Provide source text or structured task definitions');
    const w=this.domain.execute('workflow.create',{id:p.id,type:'PLAN',title:p.title,description:p.description,humanAcceptance:p.humanAcceptance}) as Workflow;
    this.domain.db.prepare('INSERT INTO plan_sources(id,body) VALUES(?,?)').run(w.id,JSON.stringify({sourceRef,source}));
    this.addDefinitions(w.id,p);return this.get(w.id);
   });
   case 'plan.list':return this.domain.list<Workflow>('workflow').filter(w=>w.type==='PLAN');
   case 'plan.get':return this.get(id());
   case 'plan.prepare':{
    const w=this.plan(id());if(w.status!=='DRAFT')throw Error('Prepare only drafts');
    this.requirePlanningSettled(w.id);
    const choice=p.profileId===undefined?this.project.listProfiles().find(x=>x.enabled&&x.role==='planning')?.id:string(p.profileId,'profileId');
    if(!choice)throw Error('No enabled Planning profile');
    return this.atomic(()=>this.scheduler.queue({workflowId:w.id,profileId:choice,kind:'planning',intent:{context:{
     source:this.source(w.id),draftTasks:this.tasks(w.id),draftPhases:this.phases(w.id),ownerDirections:p.instructions,
     profiles:this.project.listProfiles().filter(x=>x.enabled).map(({id,role,name})=>({id,role,name})),
     instruction:'Read relevant prepared inputs only. Use propose_work with proposal object containing phases (id,title,humanAcceptance), tasks (id,title,description,scope:{writes:[{repoId,path}],resources:[]},deliverables,acceptanceCriteria:[{id,description}],dependencies,executionMode,primaryAgent,contributingAgents,references,outOfScope,reviewRequirements,humanAcceptance,phaseId?,parentId?,requiresReview,requiredDelivery,hostWorkAuthorized). executionMode is DIRECT or DECOMPOSED (a parent with subtasks); humanAcceptance, requiresReview, requiredDelivery and hostWorkAuthorized are booleans; primaryAgent and contributingAgents are profile ids. An invalid proposal is refused with its reason: correct it and submit again. Use stable IDs. Preserve existing draft definitions and include only new ones in the proposal; report suggested edits to existing ones in reason; do not modify code or approve work. New definitions may be applied by owner explicitly.'
    }}}));
   }
   case 'plan.apply':return this.atomic(()=>{
    const w=this.plan(id());if(w.status!=='DRAFT')throw Error('Apply proposals only to drafts');this.requirePlanningSettled(w.id);
    const proposal=this.proposals(w.id).find(r=>r.id===string(p.proposalId,'proposalId'));
    if(!proposal)throw Error('Planning proposal unavailable or session did not succeed');
    this.addDefinitions(w.id,object(proposal.content.proposal));return this.get(w.id);
   });
   case 'plan.edit':{
    const w=this.plan(id());this.requirePlanningSettled(w.id);
    const taskId=string(p.taskId,'taskId'),t=this.domain.get<Task>('task',taskId);
    if(t.workflowId!==w.id)throw Error('Task is not in this plan');
    return this.atomic(()=>{
     const patch=object(p.patch);
     const updated=this.domain.execute('task.edit',{id:taskId,patch:{...patch,...(!t.parentId&&this.project.get().policy.requireOwnerAcceptance?{humanAcceptance:true}:{})},ownerAuthorized:p.ownerAuthorized,reason:p.reason}) as Task;
     this.validateDraftReferences(updated);
     if(updated.approved)this.validateSelected(w.id,this.selected(w.id,[updated.parentId??updated.id]));
     return updated;
    });
   }
   case 'plan.approve':return this.atomic(()=>{
    const w=this.plan(id());this.requirePlanningSettled(w.id);
    const selected=this.selected(w.id,p.taskIds);this.validateSelected(w.id,selected);
    return this.domain.execute('workflow.approve',{id:w.id,taskIds:selected.filter(t=>!t.parentId).map(t=>t.id),authorization:p.authorization});
   });
   case 'plan.finish':return this.atomic(()=>{
    const w=this.plan(id()),reason=string(p.reason,'reason');this.requirePlanningSettled(w.id);
    const top=this.tasks(w.id).filter(t=>!t.parentId&&t.status!=='CANCELLED'),rest=top.filter(t=>!t.approved);
    if(!rest.length)throw Error('Every task of this plan is already approved');
    if(rest.length===top.length)throw Error('Nothing is approved; cancel the plan instead');
    for(const t of rest)this.domain.execute('task.cancel',{id:t.id,reason,removeFromScope:true,ownerAuthorized:true});
    return this.get(w.id);
   });
   case 'plan.start':case 'plan.resume':case 'plan.pause':{
    this.plan(id());return this.domain.execute(command.replace('plan.','workflow.'),{id:id()});
   }
   case 'plan.progress':{
    const snapshot=this.get(id());return {...snapshot,eligibility:snapshot.tasks.map(t=>({taskId:t.id,...this.scheduler.taskWaiting(t)})),decisions:this.domain.list('decision',{workflowId:id()}),attempts:this.domain.list('attempt',{workflowId:id()}),submissions:this.domain.list('submission',{workflowId:id()})};
   }
   default:throw Error('Unknown plan command: '+command);
  }
 }
 execute(command:string,raw:unknown={}):unknown{return this.dispatch(command,raw);}
}
