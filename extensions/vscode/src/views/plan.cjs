const {esc,icon,command,details,json,duration,endOf,heading,steps,table,tag}=require('../core.cjs');
const {act,run,press,card,banner,page,muted,note,mono,open,reasons,taskTag,picker,record,accepting,reasonFor,cancelWorkflow}=require('../ui/parts.cjs');
const accepted=tasks=>{const top=tasks.filter(t=>t.approved&&!t.parentId);return top.length>0&&top.every(t=>t.status==='COMPLETED');};
const bar=tasks=>'<span class="bar" aria-hidden="true">'+tasks.slice(0,24).map(tone=>'<i class="'+tone+'"></i>').join('')+'</span>';

async function render(ctx){
 const plans=await ctx.command('plan.list');
 const chosen=plans.find(x=>x.id===ctx.state.planId)||plans.find(x=>x.status==='ACTIVE')||plans.at(-1);
 ctx.state.planId=chosen?.id;
 const importButton=act('Import plan',{action:'importPlan'},{kind:chosen?'secondary':'primary'});
 if(!chosen)return page(heading('Task Plan','plan'),importButton,'<div class="empty"><h2>No plan yet</h2><p>Import the prepared task plan of the project, as Markdown or as JSON definitions. Nothing runs until you approve it.</p></div>');
 const plan=await ctx.command('plan.progress',{id:chosen.id}),w=plan.workflow;
 const entries=new Map(plan.eligibility.map(x=>[x.id,x])),titles=new Map(plan.tasks.map(t=>[t.id,t.title]));
 const pending=plan.decisions.filter(d=>d.status==='PENDING'),asked=new Set(pending.map(d=>d.taskId));
 const names=new Map((await ctx.command('project.profiles')).map(p=>[p.id,p.name]));
 const approvable=['DRAFT','APPROVED','ACTIVE','PAUSED'].includes(w.status);
 const control=(w.status==='DRAFT'?run('Prepare with Planning','plan.prepare',{id:w.id}):'')+(w.status==='APPROVED'?run('Start approved work','plan.start',{id:w.id},{kind:'primary',icon:'play'}):'')+(w.status==='ACTIVE'?run('Pause work','plan.pause',{id:w.id},{icon:'pause'}):'')+(w.status==='PAUSED'?run('Resume work','plan.resume',{id:w.id},{kind:'primary',icon:'play'}):'')+(approvable?act('Cancel plan',{action:'cancelPlan',planId:w.id},{kind:'danger'}):'');
 const labels=['Prepared','Scope approved','Running',w.humanAcceptance?'Accepted by you':'Completed'];
 const at=w.status==='COMPLETED'?4:w.status==='CANCELLED'?0:w.status==='DRAFT'?(plan.tasks.length?1:0):w.status==='APPROVED'?2:accepted(plan.tasks)?3:2;
 let html='<div class="toolbar">'+picker('Plan',plans.map(p=>[p.id,p.title+', '+p.status.toLowerCase()]),chosen.id,open('plan'),'planId')+(w.status==='CANCELLED'?tag(w.status):steps(labels,at))+'</div>';
 for(const d of pending)html+=banner('wait','hand',d.question,d.taskId?'<p>'+esc(titles.get(d.taskId)||d.taskId)+'</p>':'',act('Answer now',open('decisions'),{kind:'answer'}),d.id);
 const undecided=plan.tasks.filter(t=>!t.approved&&!t.parentId&&t.status!=='CANCELLED');
 if(w.humanAcceptance&&!w.ownerAcceptedAt&&approvable&&!undecided.length&&accepted(plan.tasks))html+=banner('wait','check','Everything approved is delivered','<p>Accept the plan to complete it.</p>',command('Accept workflow','workflow.accept',{id:w.id}),'accept');
 if(approvable&&undecided.length&&accepted(plan.tasks))html+=banner('wait','check','Everything approved so far is delivered','<p>Approve the next tasks below to continue, or finish the plan without them.</p>',act('Finish without the rest',{action:'finishPlan',planId:w.id,count:undecided.length}),'next');
 if(approvable)for(const t of plan.tasks.filter(t=>t.status==='CANCELLED'&&t.approved&&!t.parentId))html+=banner('block','cross',t.title+' is cancelled but still required','<p>The plan cannot finish until you remove this task from its scope.</p>',act('Remove from the plan',{action:'removeTask',taskId:t.id}),'required '+t.id);
 const planning=plan.planningAttempts.filter(a=>['QUEUED','RUNNING'].includes(a.status));
 const queued=planning.length&&!planning[0].startedAt?(await ctx.command('scheduler.status')).attempts.find(a=>a.id===planning[0].id)?.reasons:undefined;
 if(planning.length)html+=banner('queue','clock',planning[0].startedAt?'Planning is running':'Planning waits to start','<p>'+(planning[0].startedAt?'It reads the plan and proposes task definitions. '+duration(planning[0].startedAt):reasons(queued,titles)||'It starts as soon as possible.')+'</p>',act('Open log',open('agents',{attemptId:planning[0].id})),'planning');
 const unassigned={id:undefined,title:plan.phases.length?'Tasks without a phase':'Tasks'},groups=[...plan.phases,unassigned];
 for(const phase of groups){
  const top=plan.tasks.filter(t=>t.phaseId===phase.id&&!t.parentId&&(t.approved||t.status==='CANCELLED'));
  if(!top.length)continue;
  const counted=top.filter(t=>t.status!=='CANCELLED');
  const rows=top.flatMap(t=>[t,...plan.tasks.filter(c=>c.parentId===t.id)]).map(t=>{
   const entry=entries.get(t.id),ended=['COMPLETED','CANCELLED'].includes(t.status);
   return [(t.parentId?'<span class="child">':'<span>')+press('<strong>'+esc(t.title)+'</strong><small class="mono">'+esc(t.id)+'</small>',open('task',{taskId:t.id}))+'</span>',taskTag(t,entry,asked.has(t.id)),esc(names.get(t.primaryAgent)||t.primaryAgent),t.startedAt?duration(t.startedAt,endOf(t)):'',ended?'':asked.has(t.id)?act('Answer the question',open('decisions'),{kind:'link'}):accepting(entry)?act('Accept the result',open('task',{taskId:t.id}),{kind:'link'}):entry?.reasons?.length?reasons(entry.reasons,titles):t.status==='IN_REVIEW'?'Review, then commit':'Submit for review'];
  });
  const tones=counted.map(t=>t.status==='COMPLETED'?'done':asked.has(t.id)?'wait':t.status==='IN_REVIEW'?'review':t.status==='IN_PROGRESS'?'build':'queue');
  const accept=phase.humanAcceptance&&!phase.ownerAcceptedAt&&accepted(top)?command('Accept phase','phase.accept',{id:phase.id}):'';
  html+=card(phase.title,table(['Task','Status','Agent','Elapsed','What happens next'],rows),{key:'phase '+(phase.id||''),right:'<span class="actions">'+bar(tones)+(counted.length?muted(counted.filter(t=>t.status==='COMPLETED').length+' of '+counted.length+' delivered'):'')+accept+'</span>'});
 }
 const waiting=groups.map(phase=>[phase,plan.tasks.filter(t=>t.phaseId===phase.id&&!t.parentId&&!t.approved&&t.status!=='CANCELLED')]).filter(([,list])=>list.length);
 if(waiting.length){
  const row=t=>'<div class="choice" data-key="'+esc(t.id)+'">'+(approvable?'<label class="checkbox"><input type="checkbox" name="taskIds" data-kind="list" value="'+esc(t.id)+'"><span><b>'+esc(t.title)+'</b><small class="mono">'+esc((t.scope?.writes||[]).map(x=>x.path).join(', ')||'Changes no files')+'</small></span></label>':'<span class="grow">'+esc(t.title)+'</span>')+act('Review definition',open('task',{taskId:t.id}),{kind:'link'})+'</div>';
  const list=waiting.map(([phase,tasks])=>'<fieldset data-key="'+esc(phase.id||'none')+'"><legend>'+esc(phase.title)+'</legend>'+(approvable&&tasks.length>1?'<label class="checkbox"><input type="checkbox" data-all><span class="muted">All '+tasks.length+' tasks</span></label>':'')+tasks.map(row).join('')+'</fieldset>').join('');
  html+=card('Not approved yet',approvable?'<form data-message="'+esc(JSON.stringify({action:'approvePlan',planId:w.id}))+'">'+list+'<div class="actions"><button type="submit">Approve selected tasks</button></div></form>':list,{key:'scope',cls:'dashed',right:muted(approvable?'Nothing here runs until you approve it':'The plan has ended; these tasks were not run')});
 }
 if(!plan.tasks.length)html+=card('No task definitions',note('Prepare the plan with the Planning agent, then apply its proposal.'));
 if(plan.proposals.length)html+=card('Planning proposals',plan.proposals.map(r=>details(r.content.reason||'Proposed definitions',json(r.content.proposal)+(w.status==='DRAFT'?command('Apply new draft definitions','plan.apply',{id:w.id,proposalId:r.id}):''),r.id)).join(''));
 if(plan.planningAttempts.length)html+=details('Planning sessions',table(['Agent','Status','Elapsed','Reason'],plan.planningAttempts.map(a=>[act(names.get(a.profileId)||a.profileId,open('agents',{attemptId:a.id})),tag(a.status),duration(a.startedAt,a.endedAt),esc(a.reason||'')])));
 if(plan.source?.source)html+=details('Imported source','<p class="mono">'+esc(plan.source.sourceRef||'')+'</p><pre>'+esc(plan.source.source)+'</pre>');
 const from=String(plan.source?.sourceRef||'').split(/[\\/]/).at(-1);
 let file=from;try{file=decodeURIComponent(from);}catch{/* shown as recorded */}
 return page(heading(w.title,'plan',esc((file?'From '+file:'Task plan')+(w.startedAt?', '+({COMPLETED:'took ',CANCELLED:'cancelled after ',PAUSED:'paused, started '}[w.status]||'running for ')+duration(w.startedAt,endOf(w))+(w.status==='PAUSED'?' ago':''):''))),importButton+control,html);
}
async function handle(ctx,msg){
 if(msg.action==='cancelPlan')return cancelWorkflow(ctx,msg.planId,'plan');
 if(msg.action==='finishPlan'){
  const reason=await reasonFor(ctx,'Why are the remaining tasks not needed?','Remove '+msg.count+(msg.count===1?' task':' tasks')+' that you have not approved, and finish the plan?','Finish plan');
  if(!reason)return false;
  await ctx.command('plan.finish',{id:msg.planId,reason});return true;
 }
 if(msg.action==='removeTask'){
  const reason=await reasonFor(ctx,'Why is this task no longer required?');if(!reason)return false;
  await ctx.command('task.cancel',{id:msg.taskId,reason,removeFromScope:true,ownerAuthorized:true});return true;
 }
 if(msg.action!=='approvePlan')return false;
 if(!msg.values?.taskIds?.length)throw Error('Select one or more tasks to approve.');
 await ctx.command('plan.approve',{id:msg.planId,taskIds:msg.values.taskIds});
 return true;
}
module.exports={render,handle};
