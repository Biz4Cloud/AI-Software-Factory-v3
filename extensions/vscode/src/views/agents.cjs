const {esc,icon,table,form,field,tag,details,json,duration,heading}=require('../core.cjs');
const {act,press,card,banner,page,muted,note,facts,open,reasons,chips,when}=require('../ui/parts.cjs');
const words=require('../ui/words.cjs');
const {readable}=require('../ui/log.cjs');
const isSlot=a=>!['planning','coordination'].includes(a.kind);
const LIMIT=200,filters=['All','Running','Queued','Succeeded','Failed','Cancelled'];
const second=at=>at?new Date(at).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit',second:'2-digit'}):'';
async function render(ctx){
 const [attempts,processes,containers,project,scheduler,tasks,workflows]=await Promise.all(['attempt.list','session.list','session.containers','project.get','scheduler.status','task.list','workflow.list'].map(c=>ctx.command(c)));
 const filter=filters.includes(ctx.state.agentFilter)?ctx.state.agentFilter:'All',selected=attempts.find(a=>a.id===ctx.state.attemptId);
 const byId=new Map(processes.map(p=>[p.attemptId,p])),byContainer=new Map(containers.map(p=>[p.attemptId,p])),waiting=new Map(scheduler.attempts.map(a=>[a.id,a.reasons]));
 const titles=new Map(tasks.map(t=>[t.id,t.title])),flows=new Map(workflows.map(w=>[w.id,w.title]));
 const work=a=>titles.get(a.taskId)||a.taskId||flows.get(a.workflowId)||'Workflow';
 /** Name and model as recorded for this run; the current profile only names a run that has not started. */
 const agent=a=>{const p=byId.get(a.id)?.metadata?.profile||byContainer.get(a.id)?.metadata?.profile;return {name:p?.name||project.profiles.find(x=>x.id===a.profileId)?.name||a.profileId,model:p?.model};};
 // A run that ended without a result leaves its task open; the last one can be started again.
 const unfinished=new Set((scheduler.tasks||[]).filter(t=>t.reasons.some(r=>r.code==='CONTINUATION_REQUIRED')).map(t=>t.id)),again=a=>a.status==='SUCCEEDED'&&a.kind==='implementation'&&unfinished.has(a.taskId)&&attempts.findLast(x=>x.taskId===a.taskId&&x.kind==='implementation')?.id===a.id;
 const pickRun=a=>({...open('agents',{attemptId:a.id}),reveal:'run'});
 const active=attempts.filter(a=>a.status==='RUNNING'),slots=active.filter(isSlot),host=active.length-slots.length,capacity=project.execution.capacity;
 const slot=a=>{const tone=a.kind==='verification'?'review':isSlot(a)?'build':'teal';return press('<span class="title"><span>'+icon(tone==='review'?'eye':tone==='teal'?'plan':'play',16)+esc(agent(a).name)+'</span><span class="mono">'+duration(a.startedAt)+'</span></span><strong>'+esc(work(a))+'</strong><span>'+esc(words.kind(a.kind))+(isSlot(a)?'':', uses no slot')+'</span>',pickRun(a),'work slot '+tone);};
 let html='<div class="slots">'+[...slots,...active.filter(a=>!isSlot(a))].map(slot).join('')+Array.from({length:Math.min(Math.max(0,capacity-slots.length),12)},(_,i)=>'<div class="free" data-key="free '+i+'">Free slot</div>').join('')+'</div>';

 const over=(list,id)=>['COMPLETED','CANCELLED'].includes(list.find(x=>x.id===id)?.status);
 for(const i of scheduler.issues.filter(i=>i.status!=='RESOLVED'&&!over(tasks,i.taskId)&&!over(workflows,i.workflowId)))html+=i.status==='BLOCKED'?banner('block','cross',i.description,'<p>'+esc([titles.get(i.taskId),i.reason||'The coordinator could not resolve this.'].filter(Boolean).join(': '))+'</p>'+details('Answer it yourself',form({action:'resolveIssue',id:i.id},field('Your answer','resolution','',{multiline:true}),'Settle this'))+(i.retryable===false?'':details('Try again',form({action:'retryIssue',id:i.id},field('Why should it be tried again?','reason'),'Try again')))+details('Details',json(i)),'','issue '+i.id):
  banner('queue','clock',i.description,'<p>'+esc([titles.get(i.taskId),'The coordinator is working on this ('+words.plain(i.status).toLowerCase()+').'].filter(Boolean).join(': '))+'</p>'+details('Details',json(i)),'','issue '+i.id);

 if(selected){
  const p=byId.get(selected.id),c=byContainer.get(selected.id),who=agent(selected),s=selected.status;
  const [full,reports,logs]=await Promise.all([ctx.command('session.get',{id:selected.id}),ctx.command('scheduler.reports',{attemptId:selected.id}),ctx.command('session.logs',{id:selected.id})]);
  const raw=ctx.state.rawLog===selected.id,shown=raw?logs.map((l,i)=>({key:'raw '+(l.seq??i),at:l.at,text:l.line,tone:l.stream==='stderr'?'wait':''})):readable(logs);
  const said=reports.filter(r=>r.content?.message).at(-1),reason=selected.reason||p?.reason||c?.reason;
  html+=card(work(selected)+', '+who.name,(s==='QUEUED'&&waiting.get(selected.id)?.length?'<p>'+reasons(waiting.get(selected.id),titles)+'</p>':reason?'<p>'+esc(reason)+'</p>':'')+(said?'<p class="pre">'+esc(said.content.message)+'</p>':'')+
   (logs.length?'<ol class="log" data-follow tabindex="0" aria-label="Log">'+shown.map(l=>'<li data-key="'+esc(l.key)+'"><time>'+esc(second(l.at))+'</time><span'+(l.tone?' class="'+(l.tone==='muted'?'muted':'on-'+l.tone)+'"':'')+'>'+esc(l.text)+'</span></li>').join('')+'</ol><p>'+act(raw?'Show the readable log':'Show the raw output',open('agents',{rawLog:raw?'':selected.id}),{kind:'link'})+'</p>':note(s==='QUEUED'?'The log appears when the run starts.':'No output was recorded.'))+
   (s==='QUEUED'?form({action:'cancelQueued',id:selected.id},field('Why should this run not start?','reason'),'Cancel this run'):'')+
   (['FAILED','CANCELLED'].includes(s)&&['implementation','verification','assistance'].includes(selected.kind)||again(selected)?form({action:'retryAttempt',id:selected.id},field('Why should it run again?','reason'),'Run again'):'')+
   details('Times and identity',facts([['Kind',esc(words.kind(selected.kind))],['Model',esc(who.model||'Not recorded')],['Queued',esc(when(selected.createdAt))],['Started',esc(when(selected.startedAt)||'Not started')],['Ended',esc(when(selected.endedAt)||(selected.startedAt?'Still running':'Not started'))],['Last activity',esc(when(p?.lastActivityAt)||'Not recorded')],['Last output',esc(when(p?.lastOutputAt)||'Not recorded')],['Run ID','<span class="mono">'+esc(selected.id)+'</span>']]),'times')+
   details('What the agent was given',json(full?.process?.metadata||full?.container?.metadata||'Not recorded'),'input')+details('Reports from the agent',json(reports),'reports'),
   {key:'run',right:'<div class="actions">'+tag(s)+muted(selected.startedAt?duration(selected.startedAt,selected.endedAt):'')+(selected.taskId?act('Open task',open('task',{taskId:selected.taskId})):'')+act('Copy diagnostics',{action:'copyDiagnostics',id:selected.id})+(s==='RUNNING'?act('Interrupt',{action:'interruptAttempt',id:selected.id},{kind:'danger',icon:'stop'}):'')+act('Close',open('agents',{attemptId:''}),{kind:'ghost'})+'</div>'});
 }
 const shown=attempts.filter(a=>filter==='All'||a.status===filter.toUpperCase()).reverse(),count=f=>f==='All'?attempts.length:attempts.filter(a=>a.status===f.toUpperCase()).length;
 html+=card('All runs',chips('Show runs',filters.map(f=>[f+' '+count(f),open('agents',{agentFilter:f}),f===filter]))+(shown.length?table(['Task','Agent','Status','Elapsed','What happened'],shown.slice(0,LIMIT).map(a=>{
  const p=byId.get(a.id),c=byContainer.get(a.id),who=agent(a);
  return [press('<strong>'+esc(work(a))+'</strong><small>'+esc(words.kind(a.kind))+'</small>',pickRun(a),a.id===selected?.id?'chosen':''),esc(who.name)+(who.model?'<small>'+esc(who.model)+'</small>':''),tag(a.status),a.startedAt?duration(a.startedAt,a.endedAt):'',waiting.get(a.id)?.length?reasons(waiting.get(a.id),titles):esc(a.reason||p?.reason||c?.reason||(a.status==='RUNNING'&&p?.lastActivityAt?'Last activity '+when(p.lastActivityAt):''))];
 }))+(shown.length>LIMIT?note('Only the newest '+LIMIT+' runs are shown.'):''):note(filter==='All'?'No agent has run yet.':'No run has this status.')));
 return page(heading('Agents & Logs','agents',esc(slots.length+' of '+capacity+' worker slots in use'+(host?', '+host+' planning or coordinating':''))),'',html);
}
async function handle(ctx,m){
 switch(m.action){
 case 'interruptAttempt':if(await ctx.vscode.window.showWarningMessage('Interrupt this run? Partial changes are preserved.',{modal:true},'Interrupt')==='Interrupt')await ctx.command('session.stop',{id:m.id});return true;
 case 'cancelQueued':await ctx.command('scheduler.cancelQueued',{id:m.id,reason:m.values.reason});return true;
 case 'retryAttempt':await ctx.command('scheduler.retryAttempt',{id:m.id,reason:m.values.reason});return true;
 case 'retryIssue':await ctx.command('scheduler.retryIssue',{id:m.id,reason:m.values.reason});return true;
 case 'resolveIssue':{const resolution=String(m.values.resolution||'').trim();if(!resolution)throw Error('Write your answer first.');await ctx.command('scheduler.resolveIssue',{id:m.id,resolution});return true;}
 case 'copyDiagnostics':{
 const [a,session,logs]=await Promise.all([ctx.command('attempt.get',{id:m.id}),ctx.command('session.get',{id:m.id}),ctx.command('session.logs',{id:m.id})]);
 await ctx.vscode.env.clipboard.writeText(JSON.stringify({attempt:a,process:session.process,container:session.container,logs},null,2));void ctx.vscode.window.showInformationMessage('Diagnostics copied.');return true;
 }
 default:return false;
 }
}
module.exports={render,handle};
