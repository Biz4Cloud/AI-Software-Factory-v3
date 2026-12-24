const {esc,button,command,section,table,form,field,checkbox,select,reasons,tag,details,json,duration,heading}=require('../core.cjs');
const lines=v=>(v??[]).join('\n');
const listFields=['references','outOfScope','deliverables','dependencies','contributingAgents','reviewRequirements'];
const makePatch=v=>{
 const scope={writes:v.scopeWrites??v.scope?.writes??[],resources:v.scopeResources??v.scope?.resources??[]};
 const description=v.scopeDescription??v.scope?.description;if(description)scope.description=description;
 const patch={title:v.title,description:v.description,scope,acceptanceCriteria:v.acceptanceCriteria??[],executionMode:v.executionMode,primaryAgent:v.primaryAgent,humanAcceptance:v.humanAcceptance,hostWorkAuthorized:!!v.hostWorkAuthorized};
 for(const f of listFields)patch[f]=v[f]??[];
 return patch;
};
function rowEditor(label,group,fields,values){
 const row=(item={})=>'<div class="editor-row" data-row>'+fields.map(([key,caption,multiline])=>'<label><span>'+esc(caption)+'</span>'+(multiline?'<textarea data-member="'+esc(key)+'">'+esc(item[key]??'')+'</textarea>':'<input data-member="'+esc(key)+'" value="'+esc(item[key]??'')+'">')+'</label>').join('')+'<button class="secondary" type="button" data-row-remove>Remove</button></div>';
 return '<fieldset data-rows="'+esc(group)+'"><legend>'+esc(label)+'</legend><div data-row-list>'+values.map(row).join('')+'</div><template>'+row()+'</template><button class="secondary" type="button" data-row-add>Add row</button></fieldset>';
}
async function render(ctx){
 if(!ctx.state.taskId)return heading('Task detail','plan')+'<p>Choose a task from the plan or request.</p>';
 const t=await ctx.command('task.get',{id:ctx.state.taskId});
 const f={taskId:t.id};
 const [profiles,w,schedule,attempts,submissions,checks,reviews,deliveries,decisions,children,events,allReports]=await Promise.all([
  ctx.command('project.profiles'),ctx.command('workflow.get',{id:t.workflowId}),ctx.command('scheduler.status'),ctx.command('attempt.list',f),ctx.command('submission.list',f),ctx.command('check.list',f),ctx.command('review.list',f),ctx.command('delivery.list',f),ctx.command('decision.list',f),ctx.command('task.list',{workflowId:t.workflowId}),ctx.command('event.list',f),ctx.command('scheduler.reports')
 ]);
 const reports=allReports.filter(r=>r.taskId===t.id||attempts.some(a=>a.id===r.attemptId));
 const issues=(schedule.issues??[]).filter(i=>i.taskId===t.id);
 const status=schedule.tasks.find(s=>s.id===t.id);
 const choices=profiles.filter(p=>p.enabled&&['development','devops'].includes(p.role)).map(p=>({label:p.name+' · '+p.id,value:p.id}));
 if(!choices.some(p=>p.value===t.primaryAgent))choices.push({label:t.primaryAgent+' (unavailable)',value:t.primaryAgent});
 let html='<div class="actions">'+button('Back to workflow',{action:'navigate',view:w.type==='PLAN'?'plan':'requests',planId:w.id,requestId:w.id},{secondary:true})+'</div>'+heading(t.id+' · '+t.title,'plan')+tag(!t.approved&&t.status==='PENDING'?'DRAFT':t.status)+' · '+duration(t.startedAt,t.completedAt)+'<p>Eligibility: '+esc(status?.state||'Unknown')+' · '+reasons(status?.reasons)+'</p>';
 const definition=field('Task ID','id',t.id,{readonly:true})+field('Title','title',t.title)+field('Description','description',t.description,{multiline:true})+
 field('References (one per line)','references',lines(t.references),{multiline:true,kind:'lines'})+
 field('Scope description','scopeDescription',t.scope.description??'',{multiline:true})+
 rowEditor('Repository write paths','scopeWrites',[['repoId','Repository ID'],['path','Relative path']],t.scope.writes??[])+
 field('Exclusive resources (one per line)','scopeResources',lines(t.scope.resources),{multiline:true,kind:'lines'})+
 field('Out of scope (one per line)','outOfScope',lines(t.outOfScope),{multiline:true,kind:'lines'})+
 field('Deliverables (one per line)','deliverables',lines(t.deliverables),{multiline:true,kind:'lines'})+
 rowEditor('Acceptance criteria','acceptanceCriteria',[['id','Criterion ID'],['description','Observable outcome',true]],t.acceptanceCriteria??[])+
 field('Dependencies (task IDs, one per line)','dependencies',lines(t.dependencies),{multiline:true,kind:'lines'})+
 select('Execution mode','executionMode',[{value:'DIRECT',label:'Direct'},{value:'DECOMPOSED',label:'Decomposed'}],t.executionMode)+
 select('Primary agent','primaryAgent',choices,t.primaryAgent)+
 field('Contributing profile IDs (one per line)','contributingAgents',lines(t.contributingAgents),{multiline:true,kind:'lines'})+
 field('Review requirements (one per line)','reviewRequirements',lines(t.reviewRequirements),{multiline:true,kind:'lines'})+
 checkbox('Require human acceptance','humanAcceptance',t.humanAcceptance)+
 checkbox('Authorize native host work (only when needed by the selected profile)','hostWorkAuthorized',t.hostWorkAuthorized);
 const editable=!['COMPLETED','CANCELLED'].includes(t.status)&&!['COMPLETED','CANCELLED'].includes(w.status)&&!attempts.some(a=>['RUNNING','QUEUED'].includes(a.status));
 html+=section('Definition',editable?form({action:'saveTask',taskId:t.id,updatedAt:t.updatedAt},definition,'Save definition')+button('Cancel edits',{action:'discard'},{secondary:true}):json(makePatch(t))+'<p class="muted">Settle active attempts or explicitly reopen accepted work before editing.</p>');
 if(profiles.length)html+=details('Available contributing profiles',profiles.filter(p=>p.enabled).map(p=>'<p>'+esc(p.id+' — '+p.name)+'</p>').join(''));
 const kids=children.filter(c=>c.parentId===t.id);
 if(kids.length)html+=section('Subtasks',table(['Task','State','Elapsed'],kids.map(c=>[button(c.id+' · '+c.title,{action:'navigate',view:'task',taskId:c.id}),tag(c.status),duration(c.startedAt,c.completedAt)])));
 html+=section('Activity',attempts.length?table(['Attempt','Profile / role','Status','Elapsed','Reason'],attempts.map(a=>[button(a.id,{action:'navigate',view:'agents',attemptId:a.id},{secondary:true}),esc(a.profileId+' · '+a.kind),esc(a.status),duration(a.startedAt,a.endedAt),esc(a.reason||'—')])):'No attempts yet');
 if(reports.length)html+=section('Progress and comments',reports.map(r=>details(r.action+' · '+r.createdAt,json(r.content))).join(''));
 if(issues.length)html+=section('Issues',issues.map(i=>details(i.category+' · '+i.status,json(i),i.id)).join(''));
 if(decisions.length)html+=section('Decisions',decisions.map(d=>'<p>'+esc(d.question)+' — '+esc(d.status)+'</p>').join('')+button('Open decisions',{action:'navigate',view:'decisions'}));
 const current=submissions.find(s=>s.id===t.submissionId);
 const matching=checks.filter(c=>c.submissionId===current?.id);
 const review=reviews.filter(r=>r.submissionId===current?.id).at(-1);
 const delivery=deliveries.filter(d=>d.submissionId===current?.id).at(-1);
 html+=section('Acceptance evidence',table(['Criterion','Result','Evidence'],t.acceptanceCriteria.map(c=>{const result=matching.filter(k=>k.criterionId===c.id).at(-1);return[esc(c.id+' · '+c.description),tag(result?.result||'NOT RUN'),result?.evidence!==undefined?json(result.evidence):'—'];})));
 html+=section('Submission',current?json(current):'No current submission')+
 section('Review and delivery','<p>Independent review: '+esc(t.requiresReview?(review?.result||'Pending'):'Not required')+'</p>'+(review?json(review):'')+'<p>Delivery: '+esc(t.requiredDelivery?(delivery?.result||'Pending'):'Not required')+'</p>'+(delivery?json(delivery):''));
 const evidenceReady=!!current&&(!(t.scope.writes.length||t.requiredDelivery)||!!current.candidateDigest)&&t.acceptanceCriteria.every(c=>matching.filter(k=>k.criterionId===c.id).at(-1)?.result==='PASS')&&(!t.requiresReview||review?.result==='PASS');
 if(t.status==='IN_REVIEW'&&t.humanAcceptance&&t.ownerAcceptedSubmissionId!==t.submissionId&&evidenceReady)html+='<p>Required evidence is ready for owner acceptance. '+(t.requiredDelivery?'Git delivery follows this approval.':'The engine records completion after applicable requirements are satisfied.')+'</p>'+command('Record owner acceptance','task.ownerAccept',{id:t.id,submissionId:t.submissionId});
 if(t.status==='COMPLETED'&&['ACTIVE','PAUSED'].includes(w.status))html+=button('Reopen accepted task',{action:'taskReason',command:'task.reopen',taskId:t.id},{secondary:true});
 if(t.status==='IN_REVIEW')html+=button('Request targeted correction',{action:'taskReason',command:'task.reopen',taskId:t.id},{secondary:true});
 if(t.approved&&!['COMPLETED','CANCELLED'].includes(t.status)&&!['COMPLETED','CANCELLED'].includes(w.status))html+=button('Cancel task',{action:'taskReason',command:'task.cancel',taskId:t.id},{secondary:true});
 html+=details('Historical records',json({submissions,checks,reviews,deliveries,events}));
 return html;
}
async function handle(ctx,msg){
 if(msg.action==='saveTask'){
  const task=await ctx.command('task.get',{id:msg.taskId});
  if(task.updatedAt!==msg.updatedAt)throw Error('Task changed since the editor was loaded. Copy your changes if needed, then refresh and reapply.');
  const patch=makePatch(msg.values);
  const material=['description','scope','deliverables','acceptanceCriteria','dependencies','executionMode','outOfScope','humanAcceptance','reviewRequirements','hostWorkAuthorized'];
  const changed=material.some(field=>JSON.stringify(makePatch(task)[field])!==JSON.stringify(patch[field]));
  let ownerAuthorized=false,reason;
  if(task.approved&&changed){
   const answer=await ctx.vscode.window.showWarningMessage('Apply this affected-work amendment to the approved task?',{modal:true},'Authorize amendment');
   if(answer!=='Authorize amendment')return false;
   reason=await ctx.vscode.window.showInputBox({prompt:'Reason for authorized amendment',validateInput:x=>x.trim()?null:'A reason is required'});
   if(!reason)return false;
   ownerAuthorized=true;
  }
  await ctx.command('task.edit',{id:msg.taskId,patch,ownerAuthorized,reason});return true;
 }
 if(msg.action==='taskReason'){
  const reason=await ctx.vscode.window.showInputBox({prompt:msg.command==='task.cancel'?'Cancel unfinished task? Enter the reason.':'Reason for targeted correction/reopening',validateInput:x=>x.trim()?null:'A reason is required'});
  if(!reason)return false;
  if(msg.command==='task.cancel'&&await ctx.vscode.window.showWarningMessage('Cancellation does not count as accepted work and can block dependents.',{modal:true},'Cancel task')!=='Cancel task')return false;
  await ctx.command(msg.command,{id:msg.taskId,reason});return true;
 }
 return false;
}
module.exports={render,handle,makePatch};
