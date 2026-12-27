const {esc,icon,duration,tag,details,json,heading}=require('../core.cjs');
const {act,run,press,card,banner,page,muted,note,facts,mono,open,reasons,accepting}=require('../ui/parts.cjs');
const words=require('../ui/words.cjs');
const {startable,acceptAt,defaultHome}=require('./navigation.cjs');
const LIMIT=6;

function runtimeCard(ctx,o){
 const r=ctx.state.runtime,ready=c=>!c?muted('Not checked yet'):c.available?'Ready':'<span class="on-block">Not ready'+(c.reason?': '+esc(c.reason):'')+'</span>';
 const stop=r.state==='RUNNING'?act('Stop runtime',{action:'runtime',command:'runtime stop'},{kind:'danger',icon:'stop'}):act('Start runtime',{action:'runtime',command:'runtime start'},{kind:'primary',icon:'play',disabled:!startable(r.state)});
 return card('Runtime',(r.reason?'<p>'+esc(r.reason)+'</p>':'')+facts([['Engine',esc(r.version||'Unknown')],['Data home',mono(r.dataHome||'')],...(r.pid?[['Process',esc(r.pid)]]:[]),...(o?[['Claude',ready(o.readiness.claude)],['Docker worker',ready(o.readiness.worker)]]:[])])+
  '<div class="actions">'+(o?act('Check again',{action:'probe'})+act(ctx.state.diagnostics?'Hide engine details':'Engine details',{action:'diagnostics'}):'')+stop+'</div>'+(ctx.state.diagnosticsData&&ctx.state.diagnostics&&o?details('Queue, coordinator issues and reservations',json(ctx.state.diagnosticsData)):''),{right:tag(r.state)});
}
function line(o){
 const titles=new Map(o.tasks.map(t=>[t.id,t.title])),asked=new Set(o.decisions.map(d=>d.taskId));
 const top=o.tasks.filter(t=>t.approved&&!t.parentId&&t.status!=='CANCELLED');
 const stations={queue:['Queued',[]],build:['Building',[]],review:['In review',[]],done:['Delivered',[]]};
 for(const t of top)stations[t.status==='COMPLETED'?'done':t.status==='IN_REVIEW'?'review':t.status==='IN_PROGRESS'||t.state==='RUNNING'?'build':'queue'][1].push(t);
 const tile=(t,station)=>{
  const agent=o.running.find(a=>a.taskId===t.id),kids=o.tasks.filter(k=>k.parentId===t.id&&k.status!=='CANCELLED');
  const accept=accepting(t),waits=asked.has(t.id)||accept,blocked=!agent&&t.state==='BLOCKED'&&!waits;
  const tone=waits?'wait':blocked?'block':station;
  const text=waits?(asked.has(t.id)?'Waiting for your answer':'Ready for you to accept'):station==='done'?(t.commits.length?'Commit '+t.commits.map(c=>c.commit.slice(0,7)).join(', '):'Took '+duration(t.startedAt,t.completedAt)):agent?agent.profileName+', '+duration(agent.startedAt):words.reason(t.reasons[0]||{code:t.status},titles);
  return press('<strong>'+icon({queue:'clock',build:'play',review:'eye',done:'check',wait:'hand',block:'cross'}[tone],15)+'<span>'+esc(t.title)+'</span></strong><span>'+esc(text)+'</span>'+(kids.length?'<span>'+kids.filter(k=>k.status==='COMPLETED').length+' of '+kids.length+' subtasks</span>':''),open('task',{taskId:t.id}),'work '+tone);
 };
 const later=o.tasks.filter(t=>!t.approved&&!t.parentId&&t.status!=='CANCELLED').length,phases=o.phases.length>1?', '+o.phases.filter(p=>p.completedAt).length+' of '+o.phases.length+' phases':'';
 const plan=open(o.workflow.type==='PLAN'?'plan':'requests',{planId:o.workflow.id,requestId:o.workflow.id});
 return card('Production line',top.length?'<div class="line">'+Object.entries(stations).map(([k,[name,list]])=>{
  // The newest results are the interesting ones at the end of the line.
  const shown=k==='done'?[...list].sort((a,b)=>(b.completedAt||'').localeCompare(a.completedAt||'')).slice(0,LIMIT):list.slice(0,LIMIT);
  return '<div class="station" data-key="'+k+'"><div class="title '+'on-'+k+'"><b class="'+k+'">'+list.length+'</b><h3>'+name+'</h3><i></i></div>'+shown.map(t=>tile(t,k)).join('')+(list.length>LIMIT?act((list.length-LIMIT)+' more',plan,{kind:'ghost'}):'')+'</div>';
 }).join('')+'</div>':note('No approved tasks yet.'),{right:muted(o.workflow.progress.completed+' of '+o.workflow.progress.total+' tasks delivered'+phases)})+
  (later?'<p class="muted">'+later+(later===1?' task is':' tasks are')+' not approved yet and will not run. '+act('Review the scope',plan,{kind:'link'})+'</p>':'');
}
async function render(ctx){
 const {runtime,overview:o}=ctx.state;
 if(runtime.state!=='RUNNING'||!o)return page(heading('Overview','overview'),'',banner('queue','dash',{STOPPED:'The runtime is stopped',RECOVERING:'The runtime is starting',STOPPING:'The runtime is stopping'}[runtime.state]||'The runtime does not answer','<p>Work, decisions and reports appear here while it runs.</p>'+defaultHome(runtime,ctx.state.dataHome))+runtimeCard(ctx));
 const w=o.workflow,at=w&&open(w.type==='PLAN'?'plan':'requests',{planId:w.id,requestId:w.id});
 if(ctx.state.diagnostics){const s=await ctx.command('scheduler.status');ctx.state.diagnosticsData={queued:s.attempts,issues:s.issues,reservations:s.reservations,hostSessions:o.hostSessions};}
 const phrase={DRAFT:'is waiting for your approval',APPROVED:'is approved and can start',ACTIVE:'running for '+duration(w?.startedAt),PAUSED:'is paused',COMPLETED:'completed in '+duration(w?.startedAt,w?.completedAt)};
 const actions=!w?'':(w.status==='ACTIVE'?run('Pause work','workflow.pause',{id:w.id},{icon:'pause'}):w.status==='PAUSED'?run('Resume work','workflow.resume',{id:w.id},{icon:'play'}):'')+act(w.type==='PLAN'?'Open plan':'Open request',at,{kind:'primary'});
 let html='';
 for(const d of o.decisions.slice(0,3))html+=banner('wait','hand',d.question,'<p>'+(d.taskTitle?esc(d.taskTitle)+' has been waiting for ':'Waiting for ')+duration(d.createdAt)+'.</p>',act('Answer now',open('decisions'),{kind:'answer'}),d.id);
 if(o.decisions.length>3)html+='<p>'+act((o.decisions.length-3)+' more questions',open('decisions'),{kind:'link'})+'</p>';
 const ready=o.acceptances||[];
 for(const a of ready.slice(0,3))html+=banner('wait','check',a.title+' is ready for you to accept','<p>'+(a.since?'It has been waiting for '+duration(a.since)+'.':'It waits only for you.')+'</p>',act('Review and accept',acceptAt(a),{kind:'answer'}),'accept '+a.id);
 if(ready.length>3)html+='<p class="muted">'+(ready.length-3)+' more '+(ready.length===4?'result waits':'results wait')+' for your acceptance.</p>';
 const titles=new Map(o.tasks.map(t=>[t.id,t.title]));
 for(const t of o.tasks.filter(t=>t.approved&&t.state==='BLOCKED'&&!o.decisions.some(d=>d.taskId===t.id)).slice(0,3))html+=banner('block','cross',t.title+' cannot continue','<p>'+reasons(t.reasons,titles)+'</p>',act('Open task',open('task',{taskId:t.id})),'blocked '+t.id);
 if(w)html+=line(o);
 else html+=card('Nothing is planned yet',note('Import a task plan, or describe a problem to investigate.')+'<div class="actions">'+act('Open Task Plan',open('plan'),{kind:'primary'})+act('New work request',open('requests',{newRequest:true}))+'</div>');
 html+='<div class="pair">'+card('Agents working now',o.running.length?o.running.map(a=>{
  const tone=a.kind==='verification'?'review':'build';
  return '<div class="agent" data-key="'+esc(a.attemptId)+'"><span class="tile small '+tone+'">'+icon(tone==='review'?'eye':'play',17)+'</span><div class="grow"><strong>'+esc(a.taskTitle||words.kind(a.kind))+'</strong><div class="muted">'+esc([a.profileName,a.model].filter(Boolean).join(', '))+'</div>'+(a.lastMessage?'<div>'+esc(a.lastMessage)+'</div>':'')+'</div><span class="mono">'+duration(a.startedAt)+'</span>'+act('Open log',open('agents',{attemptId:a.attemptId}))+'</div>';
 }).join(''):note(w?.status==='PAUSED'?'Work is paused. Resume it to let agents continue.':'No agent is running.'),{right:muted(o.slots.used+' of '+o.slots.capacity+' slots'+(o.hostSessions?', '+o.hostSessions+' planning or coordinating':''))})+runtimeCard(ctx,o)+'</div>';
 return page(heading('Overview','overview',w?esc(w.title)+(w.status==='ACTIVE'||w.status==='COMPLETED'?', ':' ')+phrase[w.status]:esc(o.project.name)),actions,html);
}
async function handle(ctx,m){
 if(m.action==='diagnostics'){ctx.state.diagnostics=!ctx.state.diagnostics;return true;}
 if(m.action!=='probe')return false;
 await Promise.all([ctx.command('session.probe',{}),ctx.command('session.workerProbe',{})]);return true;
}
module.exports={render,handle};
