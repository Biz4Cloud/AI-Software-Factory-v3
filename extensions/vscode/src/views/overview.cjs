const {esc,section,table,button,command,duration,reasons,tag,details,json,heading}=require('../core.cjs');
async function render(ctx){
 const runtime=ctx.state.runtime;
 const control='<div class="actions">'+button('Start runtime',{action:'runtime',command:'runtime start'},{disabled:runtime.state==='RUNNING'||runtime.state==='RECOVERING'||runtime.state==='STOPPING'})+button('Stop runtime',{action:'runtime',command:'runtime stop'},{disabled:runtime.state!=='RUNNING',secondary:true})+'</div>';
 const head=heading('Overview','overview')+section('Runtime',tag(runtime.state)+' <span class="muted">Engine '+esc(runtime.version)+' · '+esc(runtime.dataHome)+(runtime.pid?' · PID '+esc(runtime.pid):'')+'</span><p>'+esc(runtime.reason||'')+'</p>'+control);
 if(runtime.state!=='RUNNING')return head+'<p>Start or restore the local runtime to read workflow state. Previous live data is retained if a refresh fails.</p>';
 const [project,workflows,schedule,attempts,decisions,allTasks,phases]=await Promise.all([
  ctx.command('project.get'),ctx.command('workflow.list'),ctx.command('scheduler.status'),ctx.command('attempt.list'),ctx.command('decision.list'),ctx.command('task.list'),ctx.command('phase.list')
 ]);
 const active=workflows.find(w=>w.status==='ACTIVE')||workflows.find(w=>w.status==='PAUSED');
 const tasks=active?allTasks.filter(t=>t.workflowId===active.id&&t.approved):[];
 const top=tasks.filter(t=>!t.parentId),children=tasks.filter(t=>t.parentId),a=attempts.filter(a=>a.status==='RUNNING');
 const workers=a.filter(a=>!['planning','coordination'].includes(a.kind));
 const pending=decisions.filter(d=>d.status==='PENDING');
 ctx.state.navSummary={project:project.name,active:active?.title,progress:top.filter(t=>t.status==='COMPLETED').length+'/'+top.length,workers:workers.length+'/'+project.execution.capacity,decisions:pending.length};
 const progress=(label,ts)=>'<div class="metric"><span>'+esc(label)+'</span><strong>'+ts.filter(t=>t.status==='COMPLETED').length+' / '+ts.length+'</strong><progress value="'+ts.filter(t=>t.status==='COMPLETED').length+'" max="'+Math.max(1,ts.length)+'"></progress></div>';
 const authorizedPhaseIds=new Set(top.map(t=>t.phaseId).filter(Boolean));
 const progressPhases=phases.filter(p=>authorizedPhaseIds.has(p.id)).map(p=>({...p,status:p.completedAt?'COMPLETED':'PENDING'}));
 const activity=active?section(active.title+' · '+active.type,tag(active.status)+' <span class="muted">Elapsed '+duration(active.startedAt,active.completedAt)+'</span><div class="metrics">'+progress('Phases',progressPhases)+progress('Tasks',top)+progress('Subtasks',children)+'</div><div class="actions">'+(active.status==='ACTIVE'?command('Pause workflow','workflow.pause',{id:active.id}):command('Resume workflow','workflow.resume',{id:active.id}))+button('Open workflow',{action:'navigate',view:active.type==='PLAN'?'plan':'requests',planId:active.id,requestId:active.id})+'</div>'):section('Workflow','<p>No active or paused workflow.</p><div class="actions">'+button('Open Task Plan',{action:'navigate',view:'plan'})+button('New Work Request',{action:'navigate',view:'requests'})+'</div>');
 const blocking=schedule.tasks.filter(s=>tasks.some(t=>t.id===s.id)&&['BLOCKED','WAITING'].includes(s.state));
 const event=active?(await ctx.command('event.list',{workflowId:active.id})).at(-1):null;
 return head+'<h2>'+esc(project.name)+'</h2><div class="metrics"><div class="metric"><span>Worker slots</span><strong>'+esc(ctx.state.navSummary.workers)+'</strong></div><div class="metric"><span>Host planning/coordinator</span><strong>'+(a.length-workers.length)+'</strong></div><div class="metric"><span>Owner decisions</span><strong>'+pending.length+'</strong></div></div>'+activity+
 (pending.length?section('Needs your decision',pending.map(d=>'<p>'+esc(d.question)+' · Waiting '+duration(d.createdAt)+'</p>').join('')+button('Open decisions',{action:'navigate',view:'decisions'})):'')+
 section('Running attempts',a.length?table(['Task','Agent','Kind','Elapsed'],a.map(x=>[esc(x.taskId||'—'),esc(x.profileId),esc(x.kind),duration(x.startedAt)])):'No active attempts')+
 (blocking.length?section('Waiting or blocked',table(['Task','Status','Reason'],blocking.map(x=>[button(x.id,{action:'navigate',view:'task',taskId:x.id}),tag(x.state),reasons(x.reasons)]))):'')+
 (event?'<p class="muted">Last event: '+esc(event.name)+' · '+esc(event.createdAt)+'</p>':'')+
 details('Diagnostics',json({runtime,queued:schedule.attempts,issues:schedule.issues,reservations:schedule.reservations})+'<div class="actions">'+button('Probe Claude',{action:'probe',command:'session.probe'})+button('Probe worker',{action:'probe',command:'session.workerProbe'})+'</div>'+ (ctx.state.probe?json(ctx.state.probe):''));
}
async function handle(ctx,m){if(m.action!=='probe')return false;if(!['session.probe','session.workerProbe'].includes(m.command))throw Error('Invalid probe');ctx.state.probe={command:m.command,checkedAt:new Date().toISOString(),result:await ctx.command(m.command,{})};return true;}
module.exports={render,handle};
