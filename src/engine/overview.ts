import type {Attempt,Check,Decision,Domain,Phase,Review,Task,Workflow} from '../domain/index.js';
import type {ProjectConfigStore} from '../project/config.js';
import type {Scheduler} from './scheduler.js';

/** What the runtime knows about a running session; never its effective input. */
export interface SessionActivity{profileName?:string;model?:string;lastActivityAt?:string;}
export interface OverviewSources{
 session(attemptId:string):SessionActivity;
 /** Commit delivered for a submission, when Git delivery was required and passed. */
 commits(submissionId:string):{repoId:string;commit:string}[];
}
const open=(w:Workflow)=>w.status!=='CANCELLED';

/** Finished work that only the owner's acceptance completes, with the moment since it waits. */
function acceptances(domain:Domain,scheduler:Scheduler,w:Workflow,tasks:Task[]){
 const latest=(times:(string|undefined)[])=>times.filter((x):x is string=>!!x).sort().at(-1),found:{kind:'task'|'phase'|'workflow';id:string;title:string;workflowId:string;workflowType:Workflow['type'];since?:string}[]=[];
 const add=(kind:'task'|'phase'|'workflow',id:string,title:string,since?:string)=>found.push({kind,id,title,workflowId:w.id,workflowType:w.type,since});
 for(const t of tasks)if(t.status==='IN_REVIEW'&&scheduler.taskWaiting(t).reasons.some(r=>r.code==='OWNER_ACCEPTANCE'))
  add('task',t.id,t.title,latest([...domain.list<Check>('check',{taskId:t.id}),...domain.list<Review>('review',{taskId:t.id})].filter(x=>x.submissionId===t.submissionId).map(x=>x.createdAt)));
 const top=tasks.filter(t=>t.approved&&!t.parentId),done=(list:Task[])=>list.length>0&&list.every(t=>t.status==='COMPLETED');
 for(const p of domain.list<Phase>('phase',{workflowId:w.id})){const own=top.filter(t=>t.phaseId===p.id);if(p.humanAcceptance&&!p.ownerAcceptedAt&&done(own))add('phase',p.id,p.title,latest(own.map(t=>t.completedAt)));}
 if(w.humanAcceptance&&!w.ownerAcceptedAt&&done(top)&&!tasks.some(t=>!t.approved&&!t.parentId&&t.status!=='CANCELLED'))add('workflow',w.id,w.title,latest(top.map(t=>t.completedAt)));
 return found;
}

/** One consistent read of everything the navigation and the overview show, instead of one command per list. */
export function overview(domain:Domain,project:ProjectConfigStore,scheduler:Scheduler,sources:OverviewSources){
 const config=project.get(),workflows=domain.list<Workflow>('workflow'),allTasks=domain.list<Task>('task');
 const workflow=workflows.find(w=>w.status==='ACTIVE')??workflows.find(w=>w.status==='PAUSED')??workflows.findLast(open);
 const tasks=workflow?allTasks.filter(t=>t.workflowId===workflow.id):[];
 const titles=new Map(allTasks.map(t=>[t.id,t.title]));
 const running=domain.list<Attempt>('attempt').filter(a=>a.status==='RUNNING');
 const workers=running.filter(a=>!['planning','coordination'].includes(a.kind));
 const top=tasks.filter(t=>t.approved&&!t.parentId&&t.status!=='CANCELLED');
 const live=new Map(workflows.filter(w=>w.status!=='COMPLETED'&&w.status!=='CANCELLED').map(w=>[w.id,w]));
 return {
  generatedAt:new Date().toISOString(),
  project:{id:config.id,name:config.name},
  slots:{used:workers.length,capacity:config.execution.capacity},
  hostSessions:running.length-workers.length,
  workflow:workflow?{id:workflow.id,type:workflow.type,title:workflow.title,status:workflow.status,startedAt:workflow.startedAt,completedAt:workflow.completedAt,
   progress:{completed:top.filter(t=>t.status==='COMPLETED').length,total:top.length}}:null,
  phases:workflow?domain.list<Phase>('phase',{workflowId:workflow.id}).map(({id,title,completedAt})=>({id,title,completedAt})):[],
  tasks:tasks.map(t=>{
   const {state,reasons}=scheduler.taskWaiting(t);
   return {id:t.id,title:t.title,parentId:t.parentId,phaseId:t.phaseId,status:t.status,approved:t.approved,state,reasons,primaryAgent:t.primaryAgent,startedAt:t.startedAt,completedAt:t.completedAt,
    commits:t.status==='COMPLETED'&&t.submissionId?sources.commits(t.submissionId):[]};
  }),
  decisions:domain.list<Decision>('decision').filter(d=>d.status==='PENDING'&&live.has(d.workflowId)).map(d=>({...d,taskTitle:d.taskId?titles.get(d.taskId):undefined})),
  acceptances:[...live.values()].flatMap(w=>acceptances(domain,scheduler,w,allTasks.filter(t=>t.workflowId===w.id))),
  running:running.map(a=>{
   const profile=config.profiles.find(p=>p.id===a.profileId),session=sources.session(a.id);
   const last=scheduler.reports(a.id).findLast(r=>r.action==='report_progress');
   return {attemptId:a.id,kind:a.kind,workflowId:a.workflowId,taskId:a.taskId,taskTitle:a.taskId?titles.get(a.taskId):undefined,profileId:a.profileId,
    profileName:session.profileName??profile?.name??a.profileId,model:session.model??profile?.model,startedAt:a.startedAt,lastActivityAt:session.lastActivityAt,
    lastMessage:last?String(last.content.message):undefined};
  }),
 };
}
