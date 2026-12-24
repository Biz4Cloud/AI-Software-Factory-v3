const {esc,button,command,section,table,form,checkbox,reasons,tag,details,json,duration,heading}=require('../core.cjs');
async function render(ctx){
 const plans=await ctx.command('plan.list');
 const chosen=plans.find(x=>x.id===ctx.state.planId)||plans.find(x=>x.status==='ACTIVE')||plans.at(-1);
 ctx.state.planId=chosen?.id;
 let html=heading('Task Plan','plan')+'<div class="actions">'+button('Import plan',{action:'importPlan'})+plans.map(p=>button(p.title,{action:'navigate',view:'plan',planId:p.id},{secondary:p.id!==chosen?.id})).join('')+'</div>';
 if(!chosen)return html+'<p>Import the prepared project Task Plan Markdown or JSON definitions.</p>';
 const plan=await ctx.command('plan.progress',{id:chosen.id});
 const w=plan.workflow,eligible=new Map(plan.eligibility.map(x=>[x.id,x]));
 html+=section(w.title,tag(w.status)+' <span class="muted">Elapsed '+duration(w.startedAt,w.completedAt)+'</span><p>Source: '+esc(plan.source?.sourceRef||'Not recorded')+'</p>'+
  (plan.source?.source?details('View imported source','<pre>'+esc(plan.source.source)+'</pre>'):'')+
  '<div class="actions">'+(w.status==='DRAFT'?command('Prepare with Planning','plan.prepare',{id:w.id}):'')+(w.status==='APPROVED'?command('Start approved work','plan.start',{id:w.id}):'')+(w.status==='ACTIVE'?command('Pause workflow','plan.pause',{id:w.id}):'')+(w.status==='PAUSED'?command('Resume workflow','plan.resume',{id:w.id}):'')+'</div>');
 if(plan.planningAttempts.length)html+=section('Planning sessions',table(['Profile','Status','Elapsed','Reason'],plan.planningAttempts.map(a=>[esc(a.profileId),tag(a.status),duration(a.startedAt,a.endedAt),esc(a.reason||'—')])));
 if(plan.proposals.length)html+=section('Planning proposals',plan.proposals.map(r=>details(r.content.reason||'Proposed definitions',json(r.content.proposal)+(w.status==='DRAFT'?command('Apply new draft definitions','plan.apply',{id:w.id,proposalId:r.id}):''),r.id)).join(''));
 if(plan.decisions.some(d=>d.status==='PENDING'))html+=section('Unresolved decisions',plan.decisions.filter(d=>d.status==='PENDING').map(d=>'<p>'+esc(d.question)+'</p>').join('')+button('Open decisions',{action:'navigate',view:'decisions'}));
 const rows=[];
 for(const phase of [...plan.phases,{id:undefined,title:'Unassigned phase'}]){
  const top=plan.tasks.filter(t=>t.phaseId===phase.id&&!t.parentId);
  if(!top.length)continue;
  rows.push(['', '<strong>'+esc(phase.title)+'</strong>','','',phase.humanAcceptance&&!phase.ownerAcceptedAt&&top.filter(t=>t.approved).length&&top.filter(t=>t.approved).every(t=>t.status==='COMPLETED')?command('Accept phase','phase.accept',{id:phase.id}):'']);
  for(const t of top.flatMap(t=>[t,...plan.tasks.filter(c=>c.parentId===t.id)])){
   const entry=eligible.get(t.id);
   const pick=!t.parentId&&!t.approved&&t.status!=='CANCELLED'?'<input aria-label="Select '+esc(t.id)+'" type="checkbox" name="taskIds" value="'+esc(t.id)+'" data-kind="list">':'';
   rows.push([pick,button((t.parentId?'↳ ':'')+t.id+' · '+t.title,{action:'navigate',view:'task',taskId:t.id},{secondary:true}),tag(!t.approved&&t.status==='PENDING'?'DRAFT':entry?.state==='TERMINAL'?t.status:entry?.state||t.status),esc(t.primaryAgent)+' · '+duration(t.startedAt,t.completedAt),reasons(entry?.reasons)]);
  }
 }
 const content=table(['Scope','Task','Status','Agent / elapsed','Reason / action'],rows);
 html+=section('Task scope',rows.length?(['DRAFT','APPROVED','ACTIVE','PAUSED'].includes(w.status)?form({action:'approvePlan',planId:w.id},content,'Approve selected scope'):content):'<p>No task definitions. Prepare the plan, then apply a proposal.</p>');
 if(w.humanAcceptance&&!w.ownerAcceptedAt&&plan.tasks.filter(t=>t.approved&&!t.parentId).length&&plan.tasks.filter(t=>t.approved&&!t.parentId).every(t=>t.status==='COMPLETED'))html+=command('Accept workflow','workflow.accept',{id:w.id});
 return html;
}
async function handle(ctx,msg){
 if(msg.action!=='approvePlan')return false;
 if(!msg.values?.taskIds?.length)throw Error('Select one or more unapproved top-level tasks.');
 await ctx.command('plan.approve',{id:msg.planId,taskIds:msg.values.taskIds});
 return true;
}
module.exports={render,handle};
