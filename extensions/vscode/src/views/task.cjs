const {esc,icon,command,field,select,form,tag,duration,endOf,details,json,heading,steps,tabs}=require('../core.cjs');
const {act,card,banner,page,wide,muted,note,facts,mono,open,reasons,taskTag,check,chips,editForm,record,when,clock,pill,reasonFor}=require('../ui/parts.cjs');
const words=require('../ui/words.cjs');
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
const names=['Evidence','Definition','Activity','History'];
const settled=['COMPLETED','CANCELLED'];

function definition(t,{profiles,siblings,editable}){
 const agents=profiles.filter(p=>p.enabled&&['development','devops'].includes(p.role)).map(p=>({label:p.name,value:p.id}));
 if(!agents.some(p=>p.value===t.primaryAgent))agents.push({label:t.primaryAgent+' (unavailable)',value:t.primaryAgent});
 // Known choices keep their recorded order first, so an untouched list is not a change.
 const pick=(label,name,chosen,all)=>{const known=new Map(all);return '<fieldset><legend>'+esc(label)+'</legend>'+([...chosen.map(id=>[id,known.get(id)||[id,'No longer available']]),...all.filter(([id])=>!chosen.includes(id))].map(([id,[text,help]])=>check(text,name,chosen.includes(id),help,id)).join('')||note('Nothing to choose from.'))+'</fieldset>';};
 const list=(label,name,value,help='')=>field(label,name,lines(value),{multiline:true,kind:'lines'})+(help?note(help):'');
 const main=card('What to build',field('Task ID','id',t.id,{readonly:true})+field('Title','title',t.title)+field('Description','description',t.description,{multiline:true})+list('Deliverables, one per line','deliverables',t.deliverables)+list('References, one per line','references',t.references))+
  card('Done when',rowEditor('Acceptance criteria','acceptanceCriteria',[['id','ID'],['description','Observable outcome',true]],t.acceptanceCriteria??[]))+
  card('Where it may write',rowEditor('Files and folders','scopeWrites',[['repoId','Repository'],['path','Path in the repository']],t.scope.writes??[])+field('Scope in words','scopeDescription',t.scope.description??'',{multiline:true})+list('Out of scope, one per line','outOfScope',t.outOfScope)+list('Exclusive resources, one per line','scopeResources',t.scope.resources,'No other task runs while one of these is in use, for example a shared test database.'),{right:muted('Everything else is read-only')});
 const aside=card('Who does it',select('Main agent','primaryAgent',agents,t.primaryAgent)+pick('May also help','contributingAgents',t.contributingAgents??[],profiles.filter(p=>p.enabled).map(p=>[p.id,[p.name,'']]))+select('How the work is done','executionMode',[{value:'DIRECT',label:'One agent, directly'},{value:'DECOMPOSED',label:'Split into subtasks'}],t.executionMode))+
  card('Starts after',pick('Tasks that must be completed first','dependencies',t.dependencies??[],siblings.filter(x=>x.id!==t.id&&x.parentId===t.parentId&&x.status!=='CANCELLED').map(x=>[x.id,[x.title,words.plain(x.status)]])))+
  card('Before it is delivered',list('Ask the reviewer to check, one per line','reviewRequirements',t.reviewRequirements)+check('I accept it myself','humanAcceptance',t.humanAcceptance,'The task waits for you after the review passes.')+check('Allow work outside the container','hostWorkAuthorized',t.hostWorkAuthorized,'Only when the main agent needs this computer directly.'));
 const body=wide(main,aside);
 if(!editable)return banner('queue','pause',settled.includes(t.status)?'This task has ended':'Read-only while an agent works on it','<p>'+(settled.includes(t.status)?'Reopen it to change its definition.':'Interrupt the run in Agents & Logs, or wait until it ends.')+'</p>','','locked')+'<fieldset class="plain" disabled>'+body+'</fieldset>';
 return editForm({action:'saveTask',taskId:t.id,updatedAt:t.updatedAt},body,t.approved?
  {label:'Authorize and save',hint:'This task is approved. Changing what it does asks for your authorization.',extra:'<p>This task is approved. If you change what it does, evidence for the old definition no longer counts.</p>'+field('Why is this change needed?','amendmentReason')}:
  {label:'Save definition',hint:'You approve this definition later, in the plan.'});
}
const diffView=text=>'<pre class="diff">'+text.split('\n').map(l=>{const c=/^(\+\+\+|---|diff |index |new file|deleted file)/.test(l)?'muted':l[0]==='+'?'on-done':l[0]==='-'?'on-block':l.startsWith('@@')?'on-build':'';return c?'<span class="'+c+'">'+esc(l)+'</span>':esc(l);}).join('\n')+'</pre>';
async function changesCard(ctx,t){
 let c;try{c=await ctx.command('delivery.changes',{taskId:t.id});}catch(e){return card('Submitted change',note(String(e.message||e)));}
 const files=(c.repositories||[]).flatMap(r=>r.files.map(f=>({...f,repoId:r.repoId})));
 if(!c.available)return card('Submitted change',note(c.reason||'Nothing has been submitted yet.'));
 if(!files.length)return card('Submitted change',note('The submission changes no files.'));
 const o=ctx.state.openDiff,several=c.repositories.length>1;
 const rows=await Promise.all(files.map(async f=>{
  const shown=o?.taskId===t.id&&o.repoId===f.repoId&&o.path===f.path;let body='';
  if(shown){const d=await ctx.command('delivery.changes',{taskId:t.id,repoId:f.repoId,path:f.path});body=d.diff?diffView(d.diff)+(d.truncated?note('The rest of this change is too long to show here.'):''):note(f.binary?'This is a binary file.':d.reason||'No text to show.');}
  return '<div class="file" data-key="'+esc(f.repoId+' '+f.path)+'"><button type="button" class="press" aria-expanded="'+shown+'" data-message="'+esc(JSON.stringify({action:'diff',taskId:t.id,repoId:f.repoId,path:f.path}))+'"><span class="grow mono">'+esc((several?f.repoId+': ':'')+f.path)+'</span><span class="muted">'+words.plain(f.change)+'</span>'+(f.binary?'':'<span class="mono"><span class="on-done">+'+f.added+'</span> <span class="on-block">-'+f.removed+'</span></span>')+'</button>'+body+'</div>';
 }));
 return card('Submitted change',rows.join(''),{right:muted(files.length+(files.length===1?' file':' files'))});
}
async function evidence(ctx,t,d){
 const f={taskId:t.id},[checks,reviews,deliveries,changes]=await Promise.all([ctx.command('check.list',f),ctx.command('review.list',f),ctx.command('delivery.list',f),changesCard(ctx,t)]);
 const current=d.submissions.find(s=>s.id===t.submissionId),last=(list,test=()=>true)=>list.filter(x=>x.submissionId===current?.id&&test(x)).at(-1);
 const review=last(reviews),delivery=last(deliveries),results=t.acceptanceCriteria.map(c=>[c,last(checks,k=>k.criterionId===c.id)]);
 const passed=results.filter(([,r])=>r?.result==='PASS').length;
 const ready=!!current&&(!(t.scope.writes.length||t.requiredDelivery)||!!current.candidateDigest)&&passed===results.length&&(!t.requiresReview||review?.result==='PASS');
 const own=t.humanAcceptance&&t.ownerAcceptedSubmissionId!==t.submissionId;
 let html='';
 if(t.status==='IN_REVIEW'&&own&&ready)html+=banner('wait','check','Ready for you to accept','<p>'+(t.requiredDelivery?'The engine commits it after you accept.':'The task completes after you accept.')+'</p>',command('Accept result','task.ownerAccept',{id:t.id,submissionId:t.submissionId}),'accept');
 const labels=['Approved','Built',...(t.requiresReview?['Independent review']:[]),...(t.humanAcceptance?['Accepted by you']:[]),t.requiredDelivery?'Committed':'Completed'];
 const at=t.status==='COMPLETED'?labels.length:!t.approved?0:t.status!=='IN_REVIEW'?1:t.requiresReview&&review?.result!=='PASS'?2:own?labels.indexOf('Accepted by you'):labels.length-1;
 const commits=(delivery?.details?.repositories||[]).filter(r=>r.commit).map(r=>mono(r.commit.slice(0,7))+' on '+esc(r.branch||r.repoId)).join('<br>');
 html+=wide(
  card('Acceptance criteria','<ul class="criteria">'+results.map(([c,r])=>'<li data-key="'+esc(c.id)+'"><div class="grow"><b>'+esc(c.description)+'</b>'+(r?.evidence===undefined?'':typeof r.evidence==='string'?'<small>'+esc(r.evidence)+'</small>':details('Evidence',json(r.evidence),c.id))+'</div>'+tag(r?.result||'NOT RUN')+'</li>').join('')+'</ul>',{right:muted(passed+' of '+results.length+' pass')})+changes+
  (current?card('Result in the agent’s words','<p class="pre">'+esc(current.outcome)+'</p>'+(current.limitations?'<h3>Limitations</h3>'+record(current.limitations):'')):'')+
  (review?card('Independent review',record(review.findings,'Findings'),{right:tag(review.result)}):'')+
  (current?details('Recorded submission, review and delivery',json({submission:current,review,delivery})):''),
  card('Where it stands',t.status==='CANCELLED'?tag(t.status):steps(labels,at),{cls:'vertical'})+card('Details',facts([['Main agent',esc(d.names.get(t.primaryAgent)||t.primaryAgent)],['Elapsed',duration(t.startedAt,endOf(t))],['May write',t.scope.writes.map(x=>mono(x.path)).join('<br>')||'No files'],...(t.requiredDelivery?[['Commit',commits||(delivery?tag(delivery.result):'After the review')]]:[]),['Task ID',mono(t.id)]]))+subtasks(d));
 return html;
}
const subtasks=({kids})=>kids.length?card('Subtasks',kids.map(c=>'<div class="actions" data-key="'+esc(c.id)+'">'+act(c.title,open('task',{taskId:c.id}),{kind:'link'})+tag(c.status)+'</div>').join(''),{right:muted(kids.filter(k=>k.status==='COMPLETED').length+' of '+kids.length)}):'';
const span=(list,to='endedAt')=>{const ms=list.reduce((n,a)=>n+(a.startedAt?Date.parse(a[to]||new Date().toISOString())-Date.parse(a.startedAt):0),0);return duration(new Date(0).toISOString(),new Date(ms).toISOString());};
/** One release to one production target, allowed by the owner for this task only. */
async function production(ctx,t,d){
 const [allowed,systems]=await Promise.all([ctx.command('external.authorizations',{taskId:t.id}),ctx.command('external.observers')]);
 const can=t.approved&&!settled.includes(t.status)&&d.openFlow&&t.executionMode!=='DECOMPOSED';
 if(!allowed.length&&!can)return '';
 return card('Production release',(allowed.length?'':note('Agents may not release this task to production.'))+
  allowed.map(a=>{const job=d.jobs.find(j=>j.id===a.jobId);return '<div class="choice" data-key="'+esc(a.id)+'"><span><strong>'+esc(a.provider+' to '+a.target)+'</strong><small>'+esc(a.reason)+'</small></span>'+(a.jobId?muted('Used')+(job?tag(job.status):''):muted('Not used yet')+act('Take back',{action:'revokeRelease',id:a.id}))+'</div>';}).join('')+
  (!can?'':systems.length?details('Allow a production release',form({action:'allowRelease',taskId:t.id,workflowId:t.workflowId},select('System','provider',systems.map(s=>({value:s.provider,label:s.provider})),systems[0].provider)+field('Exact target, for example the short ID of a production service','target')+field('Why now?','reason'),'Allow one release')):note('To allow a release, first set up the system under External jobs in Settings.')+act('Open Services',open('settings',{settingsTab:'Services'}),{kind:'link'})),{key:'production'});
}
async function activity(ctx,t,d){
 const [all,reviews,decisions,schedule]=await Promise.all([ctx.command('scheduler.reports',{taskId:t.id}),ctx.command('review.list',{taskId:t.id}),ctx.command('decision.list',{taskId:t.id}),ctx.command('scheduler.status')]);
 const issues=(schedule.issues??[]).filter(i=>i.taskId===t.id),reviewed=k=>k==='verification';
 const runs=[...d.attempts].reverse().map(a=>{
  const mine=all.filter(r=>r.attemptId===a.id),said=mine.findLast(r=>r.action==='report_progress')?.content.message,review=reviews.find(r=>r.attemptId===a.id),tone=reviewed(a.kind)?'review':'build';
  return '<li data-key="'+esc(a.id)+'"><span class="tile small '+tone+'">'+icon(tone==='review'?'eye':'play',17)+'</span><div class="grow"><div class="title"><h3>'+esc(d.names.get(a.profileId)||a.profileId)+' <span class="muted">'+esc(words.kind(a.kind))+'</span></h3>'+tag(a.status)+'</div>'+(said?'<p>'+esc(said)+'</p>':'')+(review?'<div class="actions">'+tag(review.result)+'</div>'+record(review.findings,'Findings',a.id+' findings'):'')+(a.reason&&a.status!=='SUCCEEDED'?'<p class="muted">'+esc(a.reason)+'</p>':'')+
   '<div class="actions muted">'+(a.startedAt?'<span>Started '+esc(when(a.startedAt))+'</span><span>Worked '+duration(a.startedAt,a.endedAt)+'</span>':'<span>Not started</span>')+act('Open log',open('agents',{attemptId:a.id}),{kind:'link'})+'</div>'+(mine.length?details('Recorded messages',mine.map(r=>'<p class="muted">'+esc(clock(r.createdAt)+' '+words.plain(r.action))+'</p>'+json(r.content)).join(''),a.id+' messages'):'')+'</div></li>';
 });
 return wide(card('Runs',runs.length?'<ol class="runs">'+runs.join('')+'</ol>':note('No agent has worked on this task yet.'),{right:muted(runs.length?runs.length+(runs.length===1?' run':' runs, newest first'):'')}),
  card('Time so far',facts([['Agent work',span(d.attempts.filter(a=>!reviewed(a.kind)))],['Review',span(d.attempts.filter(a=>reviewed(a.kind)))],['Waiting for you',span(decisions.map(x=>({startedAt:x.createdAt,endedAt:x.answeredAt||endOf(t)})))]]))+subtasks(d)+
  await production(ctx,t,d)+
  (d.jobs.length?card('External jobs',d.jobs.map(j=>'<div class="choice" data-key="'+esc(j.id)+'"><span><strong>'+esc(j.provider+' to '+j.target)+'</strong><small>'+esc([j.operationRef,j.reason,j.lastObservedAt?'Checked '+when(j.lastObservedAt):'Not checked yet'].filter(Boolean).join('. '))+'</small></span>'+tag(j.status)+'</div>').join('')):'')+
  (decisions.some(x=>x.status!=='PENDING')?card('Your answers',decisions.filter(x=>x.status!=='PENDING').map(x=>'<p>'+esc(x.question)+'<br><strong>'+esc(x.answer)+'</strong></p>').join('')):'')+
  card('Problems',issues.length?issues.map(i=>details(words.plain(i.category)+', '+words.plain(i.status),'<p>'+esc(i.description||'')+'</p>'+json(i),i.id)).join('')+act('Open in Agents & Logs',open('agents'),{kind:'link'}):note('None recorded for this task.')));
}
async function history(ctx,t,d){
 const f={taskId:t.id},[flow,checks,reviews,deliveries]=await Promise.all([ctx.command('event.list',{workflowId:t.workflowId}),ctx.command('check.list',f),ctx.command('review.list',f),ctx.command('delivery.list',f)]);
 const events=flow.filter(e=>e.taskId===t.id||e.taskIds?.includes(t.id)),filters=[['Everything'],['Your actions','you'],['Agents','agent'],['Reviews','review']],chosen=filters.find(x=>x[0]===ctx.state.historyFilter)||filters[0];
 const runOf=e=>d.attempts.find(a=>a.id===e.attemptId);
 const rows=[...events.map(e=>{const [title,tone,name,by]=words.event(e.name),a=runOf(e);return {id:e.id,at:e.createdAt,title,tone,name,by:a?.kind==='verification'?'review':by,text:[a&&(d.names.get(a.profileId)||a.profileId)+', '+words.kind(a.kind).toLowerCase(),e.outcome&&words.plain(e.outcome),e.reason].filter(Boolean).join('. ')};}),
  ...reviews.map(r=>({id:r.id,at:r.createdAt,title:r.result==='PASS'?'Review passed':'Review asked for changes',tone:r.result==='PASS'?'done':'block',name:r.result==='PASS'?'check':'cross',by:'review',text:typeof r.findings==='string'?r.findings:''})),
  ...deliveries.map(x=>({id:x.id,at:x.createdAt,title:x.result==='PASS'?'Committed':'Delivery stopped',tone:x.result==='PASS'?'done':'block',name:x.result==='PASS'?'check':'cross',by:'agent',text:(x.details?.repositories||[]).map(r=>r.commit?.slice(0,7)).filter(Boolean).join(', ')}))
 ].filter(x=>!chosen[1]||x.by===chosen[1]).sort((a,b)=>b.at.localeCompare(a.at));
 const subs=d.submissions.map((s,i)=>{const r=reviews.filter(r=>r.submissionId===s.id).at(-1);return details('Submission '+(i+1)+(s.id===t.submissionId?', current':''),'<p class="muted">'+esc(when(s.createdAt))+'</p><p class="pre">'+esc(s.outcome)+'</p>'+(r?'<div class="actions">Review '+tag(r.result)+'</div>'+record(r.findings,'Findings',s.id+' findings'):''),s.id);}).reverse().join('');
 return wide(card('What happened',chips('Show',filters.map(([l])=>[l,{action:'navigate',view:'task',taskId:t.id,historyFilter:l},l===chosen[0]]))+(rows.length?'<ol class="events">'+rows.map(x=>'<li data-key="'+esc(x.id)+'"><time class="muted mono">'+esc(when(x.at))+'</time><span class="dot '+x.tone+'">'+icon(x.name,15)+'</span><div class="grow"><b>'+esc(x.title)+'</b>'+(x.text?'<small>'+esc(x.text)+'</small>':'')+'</div></li>').join('')+'</ol>':note('Nothing recorded here.')),{right:muted('Newest first')}),
  card('Submissions',subs||note('Nothing has been submitted yet.'))+card('Raw records',details('Submissions, checks, reviews, deliveries and events',json({submissions:d.submissions,checks,reviews,deliveries,events}))));
}
async function render(ctx){
 if(!ctx.state.taskId)return heading('Task','plan')+note('Choose a task from the plan or a work request.');
 const t=await ctx.command('task.get',{id:ctx.state.taskId}),f={taskId:t.id};
 const [profiles,w,schedule,attempts,submissions,siblings,decisions]=await Promise.all([ctx.command('project.profiles'),ctx.command('workflow.get',{id:t.workflowId}),ctx.command('scheduler.status'),ctx.command('attempt.list',f),ctx.command('submission.list',f),ctx.command('task.list',{workflowId:t.workflowId}),ctx.command('decision.list',f)]);
 const entry=schedule.tasks.find(s=>s.id===t.id),pending=decisions.filter(d=>d.status==='PENDING'),titles=new Map(siblings.map(x=>[x.id,x.title]));
 const live=attempts.some(a=>['RUNNING','QUEUED'].includes(a.status)),ended=settled.includes(t.status),flowEnded=settled.includes(w.status);
 const d={profiles,siblings,attempts,submissions,names:new Map(profiles.map(p=>[p.id,p.name])),kids:siblings.filter(c=>c.parentId===t.id),openFlow:!flowEnded,editable:!ended&&!flowEnded&&!live};
 const tabsOf=ctx.state.taskTabs??={},tab=names.includes(tabsOf[t.id])?tabsOf[t.id]:names[0];
 const ask=(label,command,kind)=>act(label,{action:'taskReason',command,taskId:t.id},{kind}),has=code=>entry?.reasons?.find(r=>r.code===code);
 const actions=(t.status==='COMPLETED'&&['ACTIVE','PAUSED'].includes(w.status)?ask('Reopen task','task.reopen'):'')+(t.status==='IN_REVIEW'?ask('Request a correction','task.reopen'):'')+(!ended&&!flowEnded?ask('Cancel task','task.cancel','danger'):t.status==='CANCELLED'&&t.approved&&!flowEnded?ask('Remove from the scope','task.cancel'):'');
 const sub=act(w.title,open(w.type==='PLAN'?'plan':'requests',{planId:w.id,requestId:w.id}),{kind:'link'})+taskTag(t,entry,pending.length>0)+(!ended&&!pending.length&&entry?.reasons?.length?' '+reasons(entry.reasons,titles):'');
 const outside=(entry?.reasons||[]).some(r=>r.code.startsWith('EXTERNAL_'));d.jobs=outside||tab==='Activity'?await ctx.command('external.list',f):[];
 let html=tabs('Task',names.map(n=>[n,{action:'taskTab',taskId:t.id,tab:n}]),tab);
 for(const q of pending)html+=banner('wait','hand',q.question,'<p>Work continues when you answer.</p>',act('Answer now',open('decisions'),{kind:'answer'}),q.id);
 const stopped=has('DELIVERY_BLOCKED'),last=attempts.findLast(a=>a.kind==='implementation');
 if(stopped)html+=banner('block','cross','The delivery stopped','<p>'+esc(stopped.detail||'The engine gave no reason.')+'</p><p>Correct the cause and try again. If the change itself is wrong, request a correction.</p>',act('Try the delivery again',{action:'retryDelivery',submissionId:t.submissionId},{kind:'primary',icon:'refresh'}),'delivery');
 const strange=has('UNEXPECTED_CHANGES'),unfinished=has('VERIFICATION_INCOMPLETE'),checked=attempts.findLast(a=>a.kind==='verification');
 if(strange)html+=banner('block','cross','Files outside the scope were changed','<p>'+esc(String(strange.detail||'').replace(/^Files outside[^:]*: /,''))+'</p><p>Undo these changes and check again, or request a correction. Keep them if they are right; they then stay in the folder and are not part of this task.</p>',act('Check again',{action:'retryDelivery',submissionId:t.submissionId},{kind:'primary',icon:'refresh'})+act('Keep these files',{action:'keepFiles',taskId:t.id}),'strange');
 if(unfinished)html+=banner('block','cross','The review ended without a result','<p>'+esc(unfinished.detail||'')+'</p>',['FAILED','CANCELLED'].includes(checked?.status)&&w.status==='ACTIVE'?act('Run the review again',{action:'runAgain',attemptId:checked.id},{kind:'primary',icon:'play'}):'','unfinished');
 if(has('NO_INDEPENDENT_REVIEWER'))html+=banner('block','cross','Nobody can review this result','<p>Every enabled review profile is missing or has worked on this task. Enable or add another one; the review then starts by itself.</p>',act('Open the agent profiles',open('settings',{settingsTab:'Agent profiles'})),'reviewer');
 for(const j of d.jobs.filter(j=>j.status==='UNKNOWN'&&!ended))html+=banner('block','clock','The result of an external job is not known','<p>'+esc(j.provider+' '+j.target+(j.operationRef?' ('+j.operationRef+')':''))+'</p><p>'+esc(j.reason||'')+'</p>'+(j.operationRef?'':form({action:'attachReference',id:j.id},field('Its reference at the provider','operationRef'),'Save the reference')),j.operationRef?act('Check it again',{action:'retryObservation',id:j.id},{kind:'primary',icon:'refresh'}):'','job '+j.id);
 if(has('CONTINUATION_REQUIRED')&&last)html+=banner('block','cross','The last run ended without a result','<p>Nothing continues this task until you start another run.</p>',act('Run again',{action:'runAgain',attemptId:last.id},{kind:'primary',icon:'play'}),'again');
 if(has('SUBTASK_CORRECTION_REQUIRED')){
  const review=(await ctx.command('review.list',f)).at(-1),event=(await ctx.command('event.list',{workflowId:w.id,taskId:t.id})).findLast(e=>e.name==='task.reopened');
  const found=review?.result==='FAIL'&&review.findings?(typeof review.findings==='string'?review.findings:JSON.stringify(review.findings)):event?.details?.reason||event?.reason||'';
  html+=banner('wait','hand','The assembled result was sent back','<p class="pre">'+esc(found)+'</p><p>Choose the subtask that must change. The result is reviewed again after its correction.</p>',d.kids.filter(k=>k.status==='COMPLETED').map(k=>act('Correct '+k.title,{action:'taskReason',command:'task.reopen',taskId:k.id,value:found.slice(0,2000)})).join(''),'correct');
 }
 html+=tab==='Evidence'?await evidence(ctx,t,d):tab==='Definition'?definition(t,d):tab==='Activity'?await activity(ctx,t,d):await history(ctx,t,d);
 return page(heading(t.title,'plan',sub),actions,html);
}
async function handle(ctx,msg){
 if(msg.action==='taskTab'){(ctx.state.taskTabs??={})[msg.taskId]=msg.tab;return true;}
 if(msg.action==='diff'){const o=ctx.state.openDiff,same=o?.taskId===msg.taskId&&o.repoId===msg.repoId&&o.path===msg.path;ctx.state.openDiff=same?undefined:{taskId:msg.taskId,repoId:msg.repoId,path:msg.path};return true;}
 if(msg.action==='saveTask'){
  const task=await ctx.command('task.get',{id:msg.taskId});
  if(task.updatedAt!==msg.updatedAt)throw Error('Task changed since the editor was loaded. Copy your changes if needed, then refresh and reapply.');
  const patch=makePatch(msg.values),before=makePatch(task);
  const material=['description','scope','deliverables','acceptanceCriteria','dependencies','executionMode','outOfScope','humanAcceptance','reviewRequirements','hostWorkAuthorized'];
  const amends=task.approved&&material.some(field=>JSON.stringify(before[field])!==JSON.stringify(patch[field])),reason=msg.values.amendmentReason?.trim();
  if(amends&&!reason)throw Error('Say why this approved task has to change, then authorize it again.');
  await ctx.command('task.edit',{id:msg.taskId,patch,ownerAuthorized:amends,...(reason?{reason}:{})});return true;
 }
 if(msg.action==='retryDelivery'){await ctx.command('delivery.retry',{submissionId:msg.submissionId});return true;}
 if(msg.action==='keepFiles'){
  const reason=await reasonFor(ctx,'Why are these changes right?');if(!reason)return false;
  await ctx.command('delivery.keepUnexpected',{taskId:msg.taskId,reason});return true;
 }
 if(msg.action==='allowRelease'){
  const value=k=>String(msg.values[k]||'').trim(),provider=value('provider'),target=value('target'),reason=value('reason');
  if(!target||!reason)throw Error('Enter the exact target and the reason.');
  if(await ctx.vscode.window.showWarningMessage('Allow one production release to '+target+' with '+provider+'?',{modal:true,detail:'An agent of this task can then start it without asking you again. The permission ends with that one release. Until then you can take it back.'},'Allow one release')!=='Allow one release')return false;
  await ctx.command('external.authorizeProduction',{workflowId:msg.workflowId,taskId:msg.taskId,provider,target,reason});return true;
 }
 if(msg.action==='revokeRelease'){await ctx.command('external.revokeProduction',{id:msg.id});return true;}
 if(msg.action==='attachReference'){
  const operationRef=String(msg.values.operationRef||'').trim();if(!operationRef)throw Error('Enter the reference that the provider shows for this job.');
  await ctx.command('external.attachReference',{id:msg.id,operationRef});return true;
 }
 if(msg.action==='retryObservation'){
  const reason=await reasonFor(ctx,'What did you check or correct?');if(!reason)return false;
  await ctx.command('external.retryObservation',{id:msg.id,reason});return true;
 }
 if(msg.action==='runAgain'){
  const reason=await reasonFor(ctx,'What should the next run do?');if(!reason)return false;
  await ctx.command('scheduler.retryAttempt',{id:msg.attemptId,reason});return true;
 }
 if(msg.action==='taskReason'){
  if(msg.command!=='task.cancel'){
   const reason=await reasonFor(ctx,'What has to be corrected?',undefined,undefined,msg.value);if(!reason)return false;
   await ctx.command(msg.command,{id:msg.taskId,reason});return true;
  }
  const [t,runs]=await Promise.all([ctx.command('task.get',{id:msg.taskId}),ctx.command('attempt.list',{taskId:msg.taskId})]);
  if(runs.some(a=>['QUEUED','RUNNING'].includes(a.status)))throw Error('A run of this task is queued or running. End it in Agents & Logs first, then cancel the task.');
  const waiting=(await ctx.command('task.list',{workflowId:t.workflowId})).filter(x=>x.dependencies?.includes(t.id)&&!settled.includes(x.status)),again=t.status==='CANCELLED';
  const reason=await reasonFor(ctx,again?'Why is this task no longer required?':'Why do you cancel this task?',again?undefined:'Cancel '+t.title+'? It is removed from the approved scope, so the other work can finish without it.'+(waiting.length?' These tasks depend on it and cannot start until you change their dependencies: '+waiting.map(x=>x.title).join(', ')+'.':''),'Yes, cancel the task');
  if(!reason)return false;
  await ctx.command('task.cancel',{id:t.id,reason,removeFromScope:true,ownerAuthorized:true});return true;
 }
 return false;
}
module.exports={render,handle,makePatch};
