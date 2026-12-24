import type {Domain,Workflow,Phase,Task,Attempt,Check,Review,Submission} from '../domain/index.js';
import type {ProcessSupervisor} from '../runtime/process.js';
import type {ExternalJobStore} from '../runtime/external-jobs.js';

export interface Interval {start:number;end:number}
export interface ReportSelection {workflowId:string;phaseId?:string;taskId?:string;from?:string;to?:string}
type Row={id:string;createdAt:string;updatedAt:string};
type Event=Row&{name:string;workflowId:string;taskId?:string;submissionId?:string;taskIds?:string[]};
type Decision=Row&{workflowId:string;taskId?:string;phaseId?:string;status:string;answeredAt?:string;withdrawnAt?:string;question:string};
type Marker=Interval&{kind:string;id:string;taskId?:string;phaseId?:string;label?:string};
const at=(v?:string)=>v===undefined?undefined:Date.parse(v);
const finite=(v:number|undefined):v is number=>typeof v==='number'&&Number.isFinite(v);
const earliest=(v:(number|undefined)[])=>{const times=v.filter(finite);return times.length?Math.min(...times):undefined;};
const latest=(v:(number|undefined)[])=>{const times=v.filter(finite);return times.length?Math.max(...times):undefined;};
const iso=(v:number|undefined)=>finite(v)?new Date(v).toISOString():undefined;
const span=(start:number|undefined,end:number|undefined):Interval[]=>finite(start)&&finite(end)&&end>start?[{start,end}]:[];
const sum=(ranges:Interval[])=>ranges.reduce((n,x)=>n+Math.max(0,x.end-x.start),0);
export function unionIntervals(values:Interval[]):Interval[]{
 const clean=values.filter(x=>finite(x.start)&&finite(x.end)&&x.end>x.start).map(x=>({...x})).sort((a,b)=>a.start-b.start||a.end-b.end);const out:Interval[]=[];
 for(const x of clean){const end=out.at(-1);if(end&&x.start<=end.end)end.end=Math.max(end.end,x.end);else out.push(x);}return out;
}
export function intervalMeasure(values:Interval[]){
 const points=new Map<number,number>();for(const x of values){if(x.end<=x.start||!finite(x.start)||!finite(x.end))continue;points.set(x.start,(points.get(x.start)??0)+1);points.set(x.end,(points.get(x.end)??0)-1);}
 let prior:number|undefined,count=0,wallMs=0,overlapWallMs=0,peak=0;
 for(const [time,delta] of [...points].sort((a,b)=>a[0]-b[0])){if(prior!==undefined&&count>0){wallMs+=time-prior;if(count>1)overlapWallMs+=time-prior;peak=Math.max(peak,count);}count+=delta;prior=time;}
 const sumMs=sum(values.filter(x=>finite(x.start)&&finite(x.end)));return {sumMs,wallMs,overlapWallMs,overlapEffortMs:sumMs-wallMs,peak};
}
const clip=(ranges:Interval[],start:number,end:number)=>ranges.flatMap(x=>span(Math.max(x.start,start),Math.min(x.end,end)));
const intersects=(x:Interval,y:Interval)=>x.start<y.end&&y.start<x.end;
const obj=(v:unknown):Record<string,unknown>=>v&&typeof v==='object'&&!Array.isArray(v)?v as Record<string,unknown>:{};
const str=(v:unknown):string|undefined=>typeof v==='string'?v:undefined;
const worker=(a:Attempt)=>!['planning','coordination'].includes(a.kind);
const terminal=(s:string)=>s==='COMPLETED'||s==='CANCELLED';

/** Reports actual engine records; no inferred provider duration or estimated role/model history. */
export class Reports {
 constructor(readonly domain:Domain,readonly supervisor?:Pick<ProcessSupervisor,'get'>,readonly jobs?:Pick<ExternalJobStore,'list'|'events'>){}
 private build(selection:ReportSelection,now:number){
  const workflow=this.domain.get<Workflow>('workflow',selection.workflowId);
  if(selection.phaseId&&selection.taskId)throw Error('Select a phase or a task, not both');
  const phase=selection.phaseId?this.domain.get<Phase>('phase',selection.phaseId):undefined;
  const task=selection.taskId?this.domain.get<Task>('task',selection.taskId):undefined;
  if((phase&&phase.workflowId!==workflow.id)||(task&&task.workflowId!==workflow.id))throw Error('Selection belongs to another workflow');
  const allTasks=this.domain.list<Task>('task',{workflowId:workflow.id});
  const tasks=allTasks.filter(t=>task?t.id===task.id||t.parentId===task.id:phase?t.phaseId===phase.id:true);
  const taskIds=new Set(tasks.map(t=>t.id));
  const attempts=this.domain.list<Attempt>('attempt',{workflowId:workflow.id}).filter(a=>task||phase?!!a.taskId&&taskIds.has(a.taskId):true);
  const events=this.domain.list<Event>('event',{workflowId:workflow.id});
  const decisions=this.domain.list<Decision>('decision',{workflowId:workflow.id});
  const relevantDecisions=decisions.filter(d=>d.taskId?tasks.some(t=>t.id===d.taskId||t.parentId===d.taskId):d.phaseId?(!task&&!phase||tasks.some(t=>t.phaseId===d.phaseId)||phase?.id===d.phaseId):true);
  const endOfWorkflow=terminal(workflow.status)?at(workflow.completedAt??events.findLast(e=>e.name==='workflow.cancelled')?.createdAt??workflow.updatedAt):undefined;
  const start=earliest([...(task||phase?tasks.map(t=>at(t.startedAt)):[at(workflow.startedAt)]),...attempts.map(a=>at(a.startedAt))]);
  const taskEnd=task&&terminal(task.status)?at(task.completedAt??events.findLast(e=>e.taskId===task.id&&e.name==='task.cancelled')?.createdAt??task.updatedAt):undefined;
  const windowStart=selection.from===undefined?-Infinity:Date.parse(selection.from);
  const requestedEnd=selection.to===undefined?now:Date.parse(selection.to);
  if((selection.from!==undefined&&!finite(windowStart))||!finite(requestedEnd)||requestedEnd<windowStart)throw Error('Report requires valid from/to timestamps in order');
  const windowEnd=Math.min(now,requestedEnd);
  const scopeEnd=Math.min(now,taskEnd??at(phase?.completedAt)??endOfWorkflow??now);
  const end=Math.min(windowEnd,scopeEnd);
  const created=at(task?.createdAt??phase?.createdAt??workflow.createdAt)!;
  const from=Math.min(end,Math.max(start??end,windowStart));
  const inWindow=(ranges:Interval[])=>clip(ranges,windowStart,end);
  const timestampInWindow=(timestamp:string|undefined)=>{const x=at(timestamp);return finite(x)&&x>=windowStart&&x<=end;};
  const bounded=(ranges:Interval[])=>clip(ranges,from,end);
  const approvals=events.filter(e=>e.name==='workflow.approved'&&(!task&&!phase||e.taskIds?.some(id=>taskIds.has(id)||tasks.some(t=>t.parentId===id))));
  const queueStart=earliest([...approvals.map(e=>at(e.createdAt)),...attempts.map(a=>at(a.createdAt))]);
  const effort=attempts.flatMap(a=>span(at(a.startedAt),at(a.endedAt)??(a.status==='RUNNING'?end:undefined)));
  const workers=attempts.filter(worker).flatMap(a=>span(at(a.startedAt),at(a.endedAt)??(a.status==='RUNNING'?end:undefined)));
  const queues=attempts.flatMap(a=>span(at(a.createdAt),at(a.startedAt)??at(a.endedAt)??(a.status==='QUEUED'?end:undefined)));
  const visibleAttempts=attempts.filter(a=>at(a.createdAt)!<=end&&(at(a.endedAt)??scopeEnd)>=windowStart);
  const attemptDetails=visibleAttempts.map(a=>{
   const p=this.supervisor?.get(a.id);const profile=obj(obj(p?.metadata).profile);const duration=sum(inWindow(span(at(a.startedAt),at(a.endedAt)??(a.status==='RUNNING'?end:undefined))));
   return {id:a.id,taskId:a.taskId,kind:a.kind,profileId:a.profileId,role:str(profile.role),model:str(profile.model),profileName:str(profile.name),executionContext:str(profile.executionContext),status:a.status,reason:a.reason,createdAt:a.createdAt,startedAt:a.startedAt,endedAt:a.endedAt,elapsedMs:duration,queueMs:sum(inWindow(span(at(a.createdAt),at(a.startedAt)??at(a.endedAt)??(a.status==='QUEUED'?end:undefined)))),process:p?{startedAt:p.startedAt,endedAt:p.endedAt,state:p.state,lastActivityAt:p.lastActivityAt,lastOutputAt:p.lastOutputAt,reason:p.reason,elapsedMs:p.startedAt?sum(inWindow(span(at(p.startedAt),at(p.endedAt)??(p.state!=='EXITED'?end:undefined)))):undefined}:undefined};
  });
  const pause:Marker[]=[];let pausedAt:number|undefined;
  for(const e of events){if(e.name==='workflow.paused')pausedAt??=at(e.createdAt);if(['workflow.resume','workflow.start','workflow.cancelled','workflow.completed'].includes(e.name)&&pausedAt!==undefined){pause.push(...span(pausedAt,at(e.createdAt)).map(x=>({...x,kind:'pause',id:e.id})));pausedAt=undefined;}}
  if(pausedAt!==undefined)pause.push(...span(pausedAt,end).map(x=>({...x,kind:'pause',id:workflow.id})));
  const decisionMarkers:Marker[]=relevantDecisions.flatMap(d=>span(at(d.createdAt),at(d.answeredAt??d.withdrawnAt)??end).map(x=>({...x,kind:'owner-decision',id:d.id,taskId:d.taskId,phaseId:d.phaseId,label:d.question})));
  const acceptance:Marker[]=[];
  // An owner acceptance wait starts only after the evidence needed for acceptance is recorded.
  for(const t of tasks.filter(t=>t.humanAcceptance)){
   const submissions=this.domain.list<Submission>('submission',{taskId:t.id});
   for(const s of submissions){
    const checks=this.domain.list<Check>('check',{taskId:t.id}).filter(c=>c.submissionId===s.id);
    const required=t.acceptanceCriteria.map(c=>checks.filter(k=>k.criterionId===c.id).at(-1));
    if(required.some(k=>k?.result!=='PASS'))continue;
    const review=this.domain.list<Review>('review',{taskId:t.id}).filter(r=>r.submissionId===s.id).at(-1);
    const needsCandidate=t.requiredDelivery||!!t.scope?.writes?.length;
    if((needsCandidate&&!s.candidateDigest)||(t.requiresReview&&review?.result!=='PASS'))continue;
    const parent=allTasks.find(x=>x.id===t.parentId);
    const prerequisites=[...(t.dependencies??[]),...(parent?.dependencies??[]),...allTasks.filter(x=>x.parentId===t.id&&x.approved).map(x=>x.id)];
    const prereqCompletion=prerequisites.map(id=>allTasks.find(x=>x.id===id)).map(x=>x?.status==='COMPLETED'?at(x.completedAt):undefined);
    if(prereqCompletion.some(v=>!finite(v)))continue;
    const ready=latest([at(s.createdAt),...required.map(k=>at(k?.createdAt)),t.requiresReview?at(review?.createdAt):undefined,needsCandidate?at(s.updatedAt):undefined,...prereqCompletion]);
    const accepted=events.find(e=>e.name==='task.ownerAccepted'&&e.taskId===t.id&&e.submissionId===s.id);
    const invalidated=events.find(e=>(e.taskId===t.id||allTasks.some(child=>child.id===e.taskId&&child.parentId===t.id))&&e.createdAt>s.createdAt&&['task.reopened','task.configurationRevalidated','task.cancelled','task.edited'].includes(e.name));
    if(t.submissionId!==s.id&&!accepted&&!invalidated)continue;
    acceptance.push(...span(ready,earliest([at(accepted?.createdAt),at(invalidated?.createdAt),end])).map(x=>({...x,kind:'owner-acceptance',id:s.id,taskId:t.id})));
   }
  }
  const phases=this.domain.list<Phase>('phase',{workflowId:workflow.id});
  if(!task)for(const ph of phases.filter(ph=>ph.humanAcceptance&&(!phase||phase.id===ph.id))){
   const required=allTasks.filter(t=>t.phaseId===ph.id&&t.approved&&!t.parentId);
   if(required.length&&required.every(t=>t.status==='COMPLETED'&&t.completedAt))acceptance.push(...span(latest(required.map(t=>at(t.completedAt))),at(ph.ownerAcceptedAt)??end).map(x=>({...x,kind:'owner-acceptance',id:ph.id,phaseId:ph.id})));
  }
  if(!task&&!phase&&workflow.humanAcceptance){const required=allTasks.filter(t=>t.approved&&!t.parentId);const gates=phases.filter(ph=>ph.humanAcceptance&&required.some(t=>t.phaseId===ph.id));if(required.length&&required.every(t=>t.status==='COMPLETED'&&t.completedAt)&&gates.every(ph=>ph.ownerAcceptedAt))acceptance.push(...span(latest([...required.map(t=>at(t.completedAt)),...gates.map(ph=>at(ph.ownerAcceptedAt))]),at(workflow.ownerAcceptedAt)??end).map(x=>({...x,kind:'owner-acceptance',id:workflow.id})));}
  const external:Marker[]=[];
  for(const j of this.jobs?.list({workflowId:workflow.id})??[]){if(!taskIds.has(j.taskId))continue;
   const observations=this.jobs!.events(j.id);
   for(let i=0;i<observations.length;i++){
    const ob=observations[i]!,status=str(obj(ob.body).status);if(!status||['SUCCEEDED','FAILED'].includes(status))continue;
    const kind=status==='SUBMITTED'?'external-submitted':status==='RUNNING'?'external-running':'external-uncertain';
    external.push(...span(at(str(obj(ob).at)),at(str(obj(observations[i+1]).at))??end).map(x=>({...x,kind,id:j.id,taskId:j.taskId,label:j.provider+' '+j.target})));
   }
  }
  const owner=[...decisionMarkers,...acceptance];
  // A conservative, evidenced lower bound. Only a slice with an applicable owner gate for every
  // selected unfinished task, and without known concurrent agent, queue, pause or external activity,
  // qualifies. Absent historical readiness reasons are not silently assigned to owner wait.
  const ownerOnly:Interval[]=[];
  const allOwner=bounded(owner),excluded=bounded([...effort,...queues,...pause,...external]);
  const boundary=new Set<number>([from,end]);for(const x of [...allOwner,...excluded]){boundary.add(x.start);boundary.add(x.end);}
  const lifecycle=new Map<string,Event[]>();
  for(const e of events.filter(e=>e.taskId&&['task.accepted','task.cancelled','task.reopened','task.configurationRevalidated'].includes(e.name))) {const list=lifecycle.get(e.taskId!)??[];list.push(e);lifecycle.set(e.taskId!,list);const parent=allTasks.find(t=>t.id===e.taskId)?.parentId;if(parent&&['task.reopened','task.configurationRevalidated'].includes(e.name)){const parents=lifecycle.get(parent)??[];parents.push({...e,taskId:parent});lifecycle.set(parent,parents);}const time=at(e.createdAt);if(finite(time)&&time>from&&time<end)boundary.add(time);}
  for(const t of tasks){const time=at(t.createdAt);if(finite(time)&&time>from&&time<end)boundary.add(time);}
  const points=[...boundary].sort((a,b)=>a-b);
  for(let i=0;i<points.length-1;i++){
   const slice={start:points[i]!,end:points[i+1]!};if(slice.end<=slice.start||excluded.some(x=>intersects(x,slice)))continue;
   const gates=owner.filter(x=>x.start<=slice.start&&x.end>=slice.end);if(!gates.length)continue;
   const remaining=tasks.filter(t=>{const state=lifecycle.get(t.id)?.findLast(e=>at(e.createdAt)!<=slice.start)?.name;return t.approved&&at(t.createdAt)!<=slice.start&&state!=='task.accepted'&&state!=='task.cancelled';});
   if(remaining.length){
    const covered=remaining.every(t=>gates.some(g=>g.kind==='owner-decision'&&(g.taskId?[t.id,t.parentId].includes(g.taskId):!g.phaseId||g.phaseId===t.phaseId)||g.kind==='owner-acceptance'&&g.taskId===t.id));
    // A recorded explicit yield establishes decision wait, otherwise coverage alone cannot
    // prove no hidden blocker. Acceptance gate already has positive ready evidence.
    const supported=remaining.every(t=>gates.some(g=>g.kind==='owner-acceptance'&&g.taskId===t.id)||attempts.some(a=>[t.id,t.parentId].includes(a.taskId)&&a.reason==='Owner decision wait'&&finite(at(a.endedAt))&&at(a.endedAt)!<=slice.start&&gates.some(g=>g.kind==='owner-decision'&&g.start<=at(a.endedAt)!&&(!g.taskId||[t.id,t.parentId].includes(g.taskId))&&(!g.phaseId||g.phaseId===t.phaseId))));
    if(covered&&supported)ownerOnly.push(slice);
   }else if(gates.some(g=>g.kind==='owner-acceptance'&&!g.taskId&&(!task)&&(!phase||g.phaseId===phase.id)))ownerOnly.push(slice);
  }
  const elapsedMs=sum(span(from,end)),agent=intervalMeasure(bounded(effort)),work=intervalMeasure(bounded(workers));
  const ownerOnlyMs=sum(unionIntervals(ownerOnly));
  const metrics={elapsedMs,preStartQueueMs:queueStart===undefined?null:sum(inWindow(span(queueStart,start??end))),agentSumMs:agent.sumMs,agentWallMs:agent.wallMs,agentPeak:agent.peak,workerSumMs:work.sumMs,workerWallMs:work.wallMs,workerOverlapMs:work.overlapWallMs,workerOverlapEffortMs:work.overlapEffortMs,workerPeak:work.peak,attemptQueueWallMs:sum(unionIntervals(bounded(queues))),ownerWaitMs:sum(unionIntervals(bounded(owner))),ownerOnlyWaitMs:ownerOnlyMs,elapsedExcludingOwnerOnlyMs:elapsedMs-ownerOnlyMs,externalWaitMs:sum(unionIntervals(bounded(external))),externalSubmittedMs:sum(unionIntervals(bounded(external.filter(x=>x.kind==='external-submitted')))),externalRunningMs:sum(unionIntervals(bounded(external.filter(x=>x.kind==='external-running')))),externalUncertainMs:sum(unionIntervals(bounded(external.filter(x=>x.kind==='external-uncertain')))),pauseMs:sum(unionIntervals(bounded(pause))),failedAttempts:attempts.filter(a=>a.status==='FAILED'&&timestampInWindow(a.endedAt)).length,cancelledAttempts:attempts.filter(a=>a.status==='CANCELLED'&&timestampInWindow(a.endedAt)).length,retryAttempts:attempts.filter(a=>{const d=obj(a.details);return timestampInWindow(a.createdAt)&&(!!d.retryOf||str(d.triggerId)?.startsWith('manual:')===true);}).length,resourceCapacityWaitMs:null};
  const timeline=[...attemptDetails.flatMap(a=>span(at(a.startedAt),at(a.endedAt)??(a.status==='RUNNING'?end:undefined)).map(x=>({...x,kind:a.kind,id:a.id,taskId:a.taskId,label:a.profileName??a.profileId}))),...owner,...external,...pause].flatMap(m=>bounded([m]).map(x=>({...m,...x,start:iso(x.start),end:iso(x.end)}))).sort((a,b)=>String(a.start).localeCompare(String(b.start)));
  const scope={...selection,type:task?(task.parentId?'SUBTASK':'TASK'):phase?'PHASE':'WORKFLOW',title:task?.title??phase?.title??workflow.title,status:task?.status??(phase?(phase.completedAt?'COMPLETED':'OPEN'):workflow.status),createdAt:iso(created),startedAt:iso(start),endedAt:iso(taskEnd??at(phase?.completedAt)??endOfWorkflow)};
  return {scope,generatedAt:iso(now),window:{from:selection.from,to:iso(windowEnd)},metrics,attempts:attemptDetails,timeline,limitations:['Attempt elapsed uses engine admission/settlement timestamps, not estimated provider compute time. Process timestamps, role/model appear only when persisted.','Owner-only wait is a conservative lower bound from explicit decision yields and ready acceptance evidence; historical readiness and resource/capacity categories are not fully recorded.','External durations describe observed provider states, not exact provider-side queue/start/end times. Wait categories may overlap and must not be summed into elapsed.','Explicit retry count uses recorded retry links or manual trigger identifiers; repeated corrections and continuations are not assumed to be retries.','Time windows clip durations and count timestamped outcomes inside the window; status and definitions are their current recorded values, not reconstructed historical snapshots.']};
 }
 get(selection:ReportSelection,nowMs=Date.now()){if(!finite(nowMs))throw Error('Invalid report time');const report=this.build(selection,nowMs);const rows=this.domain.list<Task>('task',{workflowId:selection.workflowId}).filter(t=>selection.taskId?t.id===selection.taskId||t.parentId===selection.taskId:selection.phaseId?t.phaseId===selection.phaseId:true).map(t=>{const r=this.build({workflowId:selection.workflowId,taskId:t.id,from:selection.from,to:selection.to},nowMs);return {...r.scope,parentId:t.parentId,metrics:r.metrics};});return {...report,rows};}
 dispatch(command:string,args:unknown){const p=obj(args);const selection=(v:unknown):ReportSelection=>{const s=obj(v),workflowId=str(s.workflowId);if(!workflowId)throw Error('workflowId is required');return {workflowId,phaseId:str(s.phaseId),taskId:str(s.taskId),from:str(s.from),to:str(s.to)};};
  switch(command){case 'report.get':case 'report.export':return this.get(selection(p));case 'report.compare':{if(!Array.isArray(p.selections)||p.selections.length<2)throw Error('Select at least two report scopes');const now=Date.now();return {generatedAt:iso(now),reports:p.selections.map(s=>this.get(selection(s),now)),note:'Compare selected actual scopes; different scope types, definitions and outcomes are not equivalent benchmarks.'};}default:throw Error('Unknown report command');}
 }
}
