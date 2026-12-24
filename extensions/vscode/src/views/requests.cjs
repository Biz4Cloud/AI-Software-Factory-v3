const {esc,icon,table,form,field,select,checkbox,tag,details,json,duration,endOf,heading}=require('../core.cjs');
const {pill,picker,act,run,press,card,banner,page,wide,muted,note,mono,open,when,cancelWorkflow}=require('../ui/parts.cjs');
const words=require('../ui/words.cjs');
const lines=v=>String(v||'').split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
const list=v=>Array.isArray(v)?v:[];
const say=v=>typeof v==='string'?v:JSON.stringify(v);
const choices=xs=>xs.map(x=>({value:x.id,label:x.name||x.title||x.id}));
const other='New request';

/** What the owner authorizes: every file, permission and risk is named before the button. */
function proposalCard(r,used,hasTasks,live){
 const p=r.content?.proposal||{},tasks=list(p.tasks).filter(t=>t&&typeof t==='object');
 const files=[...new Set(tasks.flatMap(t=>list(t.scope?.writes).map(w=>w?.path)).filter(Boolean))],resources=[...new Set(tasks.flatMap(t=>list(t.scope?.resources).map(say)))];
 const part=(title,items,show=x=>'<li>'+esc(say(x))+'</li>')=>items.length?'<h3>'+esc(title)+'</h3><ul>'+items.map(show).join('')+'</ul>':'';
 return '<section class="proposal" data-key="'+esc(r.id)+'"><div class="title"><span class="on-teal">'+(used?'Authorized solution':'Proposed solution')+'</span>'+muted(when(r.createdAt))+'</div>'+(text=>text.length>110?'<p class="pre">'+esc(text)+'</p>':'<h2>'+esc(text)+'</h2>')(p.solution?say(p.solution):r.content?.reason||'Solution')+(p.expectedOutcome?'<p>'+esc(say(p.expectedOutcome))+'</p>':'')+
  part('Files it may change',files,x=>'<li>'+mono(x)+'</li>')+part('Resources it uses',resources)+(tasks.some(t=>t.hostWorkAuthorized)?'<p class="on-wait">Part of this work runs outside the container, on this computer.</p>':'')+
  part('Risks',list(p.risks))+part('Limits it keeps',list(p.constraints))+part('Not chosen',list(p.rejectedAlternatives))+
  (tasks.length?tasks.map((t,i)=>details(t.title||t.id||'Task '+(i+1),json(t),r.id+' '+i)).join(''):json(p))+
  (r.authorizable?'<div class="actions">'+act('Authorize this solution',{action:'authorizeRequest',proposalId:r.id},{kind:'primary'})+'</div>':used?'':note(hasTasks?'Another solution was authorized.':live?'It can be authorized when the running investigation ends.':'It cannot be authorized any more: your later direction or a newer investigation replaced it.'))+'</section>';
}
function conversation(view){
 const events=[...view.conversation.map(c=>({id:c.id,when:c.createdAt,you:c.role==='OWNER',text:c.content,kind:c.evidence?.kind,evidence:c.evidence})),...view.reports.filter(r=>r.action==='report_progress').map(r=>({id:r.id,when:r.createdAt,text:r.content.message,evidence:r.content.evidence}))].sort((a,b)=>a.when.localeCompare(b.when));
 return events.map(e=>{
  const ruled=e.you?list(e.evidence?.rejectedAlternatives):[],plain=e.kind==='intake'||e.kind==='direction';
  return '<li class="message'+(e.you?' you':'')+'" data-key="'+esc(e.id||e.when)+'"><span class="dot '+(e.you?'build':'teal')+'">'+(e.you?'You':icon('factory',16))+'</span><div><div class="pre">'+esc(e.text)+'</div>'+(ruled.length?'<small>Ruled out: '+esc(ruled.map(say).join('; '))+'</small>':'')+(e.evidence&&!plain?details(e.kind==='authorization'?'What was authorized':'Evidence',json(e.evidence)):'')+'<small>'+(e.you?'':'Factory, ')+esc(when(e.when))+'</small></div></li>';
 }).join('');
}
const newRequest=first=>card(other,form({action:'createRequest'},field('Title','title')+field('Describe the problem or the outcome you want','description','',{multiline:true}),'Create request',first?'':act('Close',open('requests',{newRequest:false}),{kind:'ghost'})));

async function render(ctx){
 const items=await ctx.command('request.list');
 const current=items.find(w=>w.id===ctx.state.requestId)||items.find(w=>w.status==='ACTIVE')||items.at(-1);
 ctx.state.requestId=current?.id;
 const head=heading('Work Requests','requests','Describe a problem. Nothing changes in the code until you authorize a solution.');
 if(!current)return page(head,'',newRequest(true)+note('Agents look into the problem without changing source files, then propose a solution.'));
 const [view,project,workflows]=await Promise.all([ctx.command('request.get',{id:current.id}),ctx.command('project.get'),ctx.command('workflow.list')]),w=view.workflow;
 const profiles=project.profiles.filter(p=>p.enabled&&['development','devops'].includes(p.role));
 const terminal=['COMPLETED','CANCELLED'].includes(w.status),hasTasks=view.tasks.some(t=>t.approved),live=view.attempts.find(a=>['QUEUED','RUNNING'].includes(a.status));
 const busy=workflows.find(x=>x.id!==w.id&&x.status==='ACTIVE'),ready=view.proposals.some(p=>p.authorizable);
 const used=new Set(view.conversation.filter(c=>c.evidence?.kind==='authorization').map(c=>c.evidence.proposalId));
 const investigating=live?.kind==='investigation',startable=['DRAFT','APPROVED','PAUSED'].includes(w.status);
 const state=!terminal&&investigating?pill('build','eye',live.status==='QUEUED'?'Investigation queued':'Investigating'):!terminal&&ready?pill('teal','check','Solution proposed'):tag(w.status);
 const actions=(startable?run(w.status==='PAUSED'?'Resume request':'Start request','request.start',{id:w.id},{icon:'play',disabled:!!busy}):'')+(w.status==='ACTIVE'?run('Pause request','workflow.pause',{id:w.id},{icon:'pause'}):'')+(terminal?'':act('Cancel request',{action:'cancelRequest'},{kind:'danger'}))+(ctx.state.newRequest?'':act(other,open('requests',{newRequest:true}),{kind:'primary'}));
 let html=(ctx.state.newRequest?newRequest():'')+'<div class="toolbar">'+picker('Request',[...items].reverse().map(x=>[x.id,x.title+', '+words.plain(x.status).toLowerCase()]),w.id,open('requests'),'requestId')+'<span>'+state+' '+muted(duration(w.startedAt,endOf(w)))+'</span></div>';
 for(const d of view.decisions.filter(d=>d.status==='PENDING'))html+=banner('wait','hand',d.question,'<p>Work continues when you answer.</p>',act('Answer now',open('decisions'),{kind:'answer'}),d.id);
 if(view.investigationBlocker)html+=banner('block','cross','The investigation cannot start','<p>'+esc(view.investigationBlocker.replace(/^Error: /,''))+'</p>',act('Open settings',open('settings',{settingsTab:'Agent profiles'})),'blocker');
 if(busy&&startable)html+=banner('queue','clock','Another workflow is running','<p>Finish or pause '+esc(busy.title)+' before this request can start.</p>',act('Open it',open(busy.type==='PLAN'?'plan':'requests',{planId:busy.id,requestId:busy.id})),'busy');
 if(w.humanAcceptance&&!w.ownerAcceptedAt&&hasTasks&&view.tasks.filter(t=>t.approved&&!t.parentId).every(t=>t.status==='COMPLETED'))html+=banner('wait','hand','All tasks are done','<p>Check the results and accept the request.</p>',run('Accept the results','workflow.accept',{id:w.id},{kind:'answer'}),'accept');

 let left=card('Conversation','<ol class="talk">'+conversation(view)+'</ol>'+(investigating?'<p class="on-build">'+(live.status==='QUEUED'?'The investigation is queued.':'An agent is investigating. Findings appear here.')+' '+act('Open log',open('agents',{attemptId:live.id}),{kind:'link'})+'</p>':'')+
  (terminal?'':form({action:'discussRequest'},field('Your direction or question','content','',{multiline:true,placeholder:'For example: keep the function names as they are'})+details('Rule something out',field('Solutions you do not want, one per line','rejectedAlternatives','',{multiline:true})),'Send')));
 if(view.tasks.length)left+=card('Tasks and results',table(['Task','Status','Elapsed','Delivery'],view.tasks.map(t=>{const evidence=view.submissions.find(s=>s.taskId===t.id),last=evidence?.delivery?.at(-1);return [press('<strong>'+esc(t.title)+'</strong>',open('task',{taskId:t.id})),tag(t.status),t.startedAt?duration(t.startedAt,endOf(t)):'',last?tag(last.result):'Not delivered'];}))+details('Recorded evidence',json(view.submissions)));
 if(view.attempts.length)left+=card('Runs',table(['Work','Status','Elapsed','What happened'],view.attempts.map(a=>[press('<strong>'+esc(words.kind(a.kind))+'</strong><small>'+esc(project.profiles.find(p=>p.id===a.profileId)?.name||a.profileId)+'</small>',open('agents',{attemptId:a.id})),tag(a.status),a.startedAt?duration(a.startedAt,a.endedAt):'',esc(a.reason||'')])));

 // The solution that counts is first: the authorized one, otherwise the one that can be authorized, otherwise the newest.
 const order=[...view.proposals].reverse(),first=order.find(p=>used.has(p.id))||order.find(p=>p.authorizable)||order[0],rest=order.filter(p=>p!==first);
 let right=first?proposalCard(first,used.has(first.id),hasTasks,!!live):terminal||hasTasks?'':card('Proposed solution',note(w.status==='DRAFT'?'Start the request to have an agent look into it.':'No solution has been proposed yet.'));
 if(rest.length)right+=details(rest.length+' earlier '+(rest.length===1?'proposal':'proposals'),rest.map(p=>proposalCard(p,used.has(p.id),hasTasks,!!live)).join(''),'earlier');
 if(!terminal&&!hasTasks){
  const repositories=project.repositories.filter(r=>r.kind==='project');
  right+=card('Other ways to finish',live?note('Available when the current investigation ends.'):
   (w.status==='ACTIVE'?'<div class="actions">'+run('Investigate further','request.investigate',{id:w.id})+'</div>':'')+
   (profiles.length&&repositories.length?details('You already know the correction',form({action:'authorizeDirect'},field('Agreed solution','solution')+field('Expected outcome','expectedOutcome')+field('Task title','title')+select('Agent profile','primaryAgent',choices(profiles),profiles[0].id)+select('Repository','repoId',choices(repositories),repositories[0].id)+field('Files it may change, one per line','paths','',{multiline:true})+field('Deliverable','deliverable')+field('How you will know it works','criterion')+checkbox('Allow this task to work outside the container (only if the profile needs it)','hostWorkAuthorized',false)+checkbox('Start now (no other workflow may be running)','start',!busy),'Authorize this correction'),'direct'):'')+
   details('Close with findings only',form({action:'closeRequest'},field('Findings you accept','findings','',{multiline:true})+(w.humanAcceptance?checkbox('I accept these findings','ownerAccepted',false):''),'Close without changes'),'close'));
 }
 return page(head,actions,html+wide(left,right||card('Description','<p class="pre">'+esc(w.description)+'</p>')));
}
async function handle(ctx,m){
 const id=ctx.state.requestId,v=m.values||{},sure=async(text,label)=>await ctx.vscode.window.showWarningMessage(text,{modal:true},label)===label;
 switch(m.action){
 case 'createRequest':{const result=await ctx.command('request.create',{title:v.title,description:v.description});ctx.state.requestId=result.workflow.id;ctx.state.newRequest=false;return true;}
 case 'discussRequest':await ctx.command('request.discuss',{id,content:v.content,rejectedAlternatives:lines(v.rejectedAlternatives)});return true;
 case 'authorizeRequest':if(!await sure('Authorize source changes for this exact proposal?','Authorize'))return false;await ctx.command('request.authorize',{id,proposalId:m.proposalId});return true;
 case 'authorizeDirect':{
  const paths=lines(v.paths);if(!paths.length)throw Error('Name the files this correction may change, relative to the repository.');
  const p={solution:v.solution,expectedOutcome:v.expectedOutcome,tasks:[{title:v.title,description:v.solution,scope:{writes:paths.map(path=>({repoId:v.repoId,path})),resources:[]},deliverables:[v.deliverable],acceptanceCriteria:[{id:'AC',description:v.criterion}],primaryAgent:v.primaryAgent,executionMode:'DIRECT',hostWorkAuthorized:!!v.hostWorkAuthorized}]};
  if(!await sure('Authorize this exact correction?','Authorize'))return false;await ctx.command('request.authorize',{id,proposal:p,start:!!v.start});return true;
 }
 case 'cancelRequest':return cancelWorkflow(ctx,id,'request');
 case 'closeRequest':if(!await sure('Close this request with findings and no implementation?','Close'))return false;await ctx.command('request.close',{id,findings:v.findings,ownerAccepted:!!v.ownerAccepted});return true;
 default:return false;
 }
}
module.exports={render,handle};
