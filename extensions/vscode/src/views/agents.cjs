const {esc,button,command,section,table,form,field,tag,details,json,duration,reasons}=require('../core.cjs');
const isSlot=a=>!['planning','coordination'].includes(a.kind);
async function render(ctx){
 const [attempts,processes,containers,project,scheduler]=await Promise.all(['attempt.list','session.list','session.containers','project.get','scheduler.status'].map(c=>ctx.command(c)));
 const active=attempts.filter(a=>a.status==='RUNNING');
 const filters=['All','Running','Queued','Succeeded','Failed','Cancelled'];
 const filter=ctx.state.agentFilter||'All';
 const selected=attempts.find(a=>a.id===ctx.state.attemptId);
 const byId=new Map(processes.map(p=>[p.attemptId,p]));
 const byContainer=new Map(containers.map(p=>[p.attemptId,p]));
 const waiting=new Map(scheduler.attempts.map(a=>[a.id,a.reasons]));
 const shown=attempts.filter(a=>filter==='All'||a.status===filter.toUpperCase()).reverse();
 const activeSlots=active.filter(isSlot).length;
 let html='<h1>Agents &amp; Logs</h1><p>Worker slots '+activeSlots+'/'+project.execution.capacity+' · '+active.filter(a=>!isSlot(a)).length+' planning/coordinator attempts</p>'+
  '<div class="actions">'+filters.map(f=>button(f,{action:'navigate',view:'agents',agentFilter:f},{secondary:f!==filter})).join('')+'</div>';
 html+=table(['Profile / model','Work','State','Elapsed','Reason / last activity'],shown.slice(0,200).map(a=>{
  const p=byId.get(a.id),c=byContainer.get(a.id),profile=p?.metadata?.profile||c?.metadata?.profile;
  return [button((profile?.name||a.profileId)+' · '+(profile?.model||'Not recorded'),{action:'navigate',view:'agents',attemptId:a.id},{secondary:true}),esc((a.taskId||'Workflow')+' · '+a.kind),tag(a.status),duration(a.startedAt,a.endedAt),waiting.has(a.id)?reasons(waiting.get(a.id)):esc(a.reason||p?.reason||c?.reason||p?.lastActivityAt||'—')];
 }));
 if(shown.length>200)html+='<p>Showing most recent 200 attempts.</p>';
 if(selected){
  const p=byId.get(selected.id),c=byContainer.get(selected.id);
  const reports=await ctx.command('scheduler.reports',{attemptId:selected.id});
  const logs=await ctx.command('session.logs',{id:selected.id});
  html+=section('Attempt '+selected.id,tag(selected.status)+' <span class="muted">'+esc(selected.kind)+'</span>'+
    '<p>Queued '+esc(selected.createdAt)+' · Started '+esc(selected.startedAt||'—')+' · Ended '+esc(selected.endedAt||'—')+'</p>'+
    '<p>Last activity '+esc(p?.lastActivityAt||'Not recorded')+' · Last output '+esc(p?.lastOutputAt||'Not recorded')+'</p>'+
    '<p>'+esc(selected.reason||p?.reason||c?.reason||'')+'</p>'+
    (selected.taskId?button('Open task',{action:'navigate',view:'task',taskId:selected.taskId}):'')+
    (selected.status==='RUNNING'?button('Interrupt attempt',{action:'interruptAttempt',id:selected.id}):'')+
    (selected.status==='QUEUED'?form({action:'cancelQueued',id:selected.id},field('Reason','reason'),'Cancel queued attempt'):'')+
    (['FAILED','CANCELLED'].includes(selected.status)&&['implementation','verification','assistance'].includes(selected.kind)?form({action:'retryAttempt',id:selected.id},field('Reason for targeted retry','reason'),'Retry attempt'):'')+
    details('Effective session input',json(p?.metadata||c?.metadata||'Not recorded'))+
    details('Recorded reports',json(reports))+
    '<h3>Available logs (latest bounded output)</h3><pre>'+esc(logs.map(l=>l.at+' '+l.stream+' '+l.line).join('\n')||'No captured output')+'</pre>'+
    button('Copy diagnostics',{action:'copyDiagnostics',id:selected.id}));
 }
 if(scheduler.issues.length)html+=section('Coordinator issues',scheduler.issues.map(i=>details(i.category+' · '+i.status,'<p>'+esc(i.description)+'</p><p>'+esc(i.reason||'')+'</p>'+(i.status==='BLOCKED'?form({action:'retryIssue',id:i.id},field('Reason','reason'),'Retry issue'):'')+json(i),i.id)).join(''));
 return html;
}
async function handle(ctx,m){
 switch(m.action){
 case 'interruptAttempt':if(await ctx.vscode.window.showWarningMessage('Interrupt this attempt? Partial changes are preserved.','Interrupt')==='Interrupt')await ctx.command('session.stop',{id:m.id});return true;
 case 'cancelQueued':await ctx.command('scheduler.cancelQueued',{id:m.id,reason:m.values.reason});return true;
 case 'retryAttempt':await ctx.command('scheduler.retryAttempt',{id:m.id,reason:m.values.reason});return true;
 case 'retryIssue':await ctx.command('scheduler.retryIssue',{id:m.id,reason:m.values.reason});return true;
 case 'copyDiagnostics':{
 const a=await ctx.command('attempt.get',{id:m.id}),p=(await ctx.command('session.list')).find(x=>x.attemptId===m.id),logs=await ctx.command('session.logs',{id:m.id});
 await ctx.vscode.env.clipboard.writeText(JSON.stringify({attempt:a,process:p,logs},null,2));await ctx.vscode.window.showInformationMessage('Diagnostics copied.');return true;
 }
 default:return false;
 }
}
module.exports={render,handle};
