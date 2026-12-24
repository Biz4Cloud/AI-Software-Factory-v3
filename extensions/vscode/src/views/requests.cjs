const {esc,button,command,section,table,form,field,select,checkbox,tag,details,json,duration,heading}=require('../core.cjs');
const lines=v=>String(v||'').split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
const choices=xs=>xs.map(x=>({value:x.id,label:x.name||x.title||x.id}));
function proposalView(r){
 const p=r.content?.proposal||{};
 return '<h3>'+esc(p.solution||r.content?.reason||'Proposed solution')+'</h3><p>'+esc(p.expectedOutcome||'')+'</p>'+
  ['constraints','rejectedAlternatives','risks'].map(k=>Array.isArray(p[k])&&p[k].length?'<p><strong>'+esc(k==='rejectedAlternatives'?'Rejected alternatives':k)+'</strong>: '+esc(p[k].join(' · '))+'</p>':'').join('')+
  (Array.isArray(p.tasks)?p.tasks.map(t=>details(t.title||t.id||'Task',json(t))).join(''):json(p))+
  (r.authorizable?button('Authorize this solution',{action:'authorizeRequest',proposalId:r.id}):'<p class="muted">Not currently authorizable. Check latest direction and investigation status.</p>');
}
async function render(ctx){
 const items=await ctx.command('request.list');
 const current=items.find(w=>w.id===ctx.state.requestId)||items.find(w=>w.status==='ACTIVE')||items.at(-1);
 ctx.state.requestId=current?.id;
 let out=heading('Work Requests','requests')+'<div class="actions">'+items.map(w=>button(w.title,{action:'navigate',view:'requests',requestId:w.id},{secondary:current?.id!==w.id})).join('')+'</div>'+
  details('New request',form({action:'createRequest'},field('Title','title')+field('Describe the problem or desired outcome','description','',{multiline:true}),'Create request'));
 if(!current)return out+'<p>Describe a problem to investigate, or create a request for a known correction. Investigation cannot write project source.</p>';
 const view=await ctx.command('request.get',{id:current.id}), w=view.workflow;
 const project=await ctx.command('project.get');
 const profiles=project.profiles.filter(p=>p.enabled&&['development','devops'].includes(p.role));
 const terminal=['COMPLETED','CANCELLED'].includes(w.status),hasTasks=view.tasks.some(t=>t.approved),live=view.attempts.some(a=>['QUEUED','RUNNING'].includes(a.status));
 const other=(await ctx.command('workflow.list')).find(x=>x.id!==w.id&&x.status==='ACTIVE');
 out+=section(w.title,tag(w.status)+' <span class="muted">'+duration(w.startedAt,w.completedAt)+'</span><p>'+esc(w.description)+'</p>'+
  (other?'<p class="muted">Finish or pause and settle '+esc(other.title)+' before starting this request.</p>':'')+
  '<div class="actions">'+(['DRAFT','APPROVED','PAUSED'].includes(w.status)?command(w.status==='PAUSED'?'Resume request':'Start request','request.start',{id:w.id},{disabled:!!other}):'')+
  (w.status==='ACTIVE'?command('Pause request','workflow.pause',{id:w.id}):'')+
  (w.status==='ACTIVE'&&!hasTasks&&!live?command('Continue investigation','request.investigate',{id:w.id}):'')+'</div>'+
  (view.investigationBlocker?'<p>'+esc(view.investigationBlocker)+'</p>':''));
 const events=[...view.conversation.map(c=>({when:c.createdAt,who:c.role==='OWNER'?'You':'Factory',body:esc(c.content)+(c.evidence?details('Details',json(c.evidence)):'')})),...view.reports.filter(r=>r.action==='report_progress').map(r=>({when:r.createdAt,who:'Factory',body:esc(r.content.message)+(r.content.evidence?details('Evidence',json(r.content.evidence)):'')}))].sort((a,b)=>a.when.localeCompare(b.when));
 out+=section('Conversation',events.length?events.map(e=>'<div class="entry"><strong>'+e.who+'</strong> <span class="muted">'+esc(e.when)+'</span><div>'+e.body+'</div></div>').join(''):'<p>No messages.</p>');
 if(!terminal)out+=form({action:'discussRequest'},field('Your direction or feedback','content','',{multiline:true})+field('Rejected alternatives (one per line)','rejectedAlternatives','',{multiline:true}),'Send');
 if(view.proposals.length)out+=section('Proposals',view.proposals.map(proposalView).join(''));
 if(!terminal&&!hasTasks&&!live){
  const repositories=project.repositories.filter(r=>r.kind==='project');
  if(profiles.length&&repositories.length)out+=details('Authorize a known correction without investigation',form({action:'authorizeDirect'},field('Agreed solution','solution')+field('Expected outcome','expectedOutcome')+field('Task title','title')+select('Implementation profile','primaryAgent',choices(profiles),profiles[0].id)+select('Repository','repoId',choices(repositories),repositories[0].id)+field('Write paths (one relative path per line)','paths','',{multiline:true})+field('Deliverable','deliverable')+field('Acceptance criterion','criterion')+checkbox('Authorize native host execution for this task (only if selected profile requires it)','hostWorkAuthorized',false)+checkbox('Start immediately (requires no other active workflow)','start',!other),'Authorize explicit correction'));
  out+=details('Close with findings only',form({action:'closeRequest'},field('Accepted findings','findings','',{multiline:true})+(w.humanAcceptance?checkbox('Accept findings','ownerAccepted',false):''),'Close without tasks'));
 }
 if(view.attempts.length)out+=section('Investigation and work attempts',table(['Role','Profile','Status','Elapsed','Reason'],view.attempts.map(a=>[esc(a.kind),esc(a.profileId),tag(a.status),duration(a.startedAt,a.endedAt),esc(a.reason||'—')])));
 if(view.tasks.length)out+=section('Authorized tasks and results',table(['Task','State','Elapsed','Delivery'],view.tasks.map(t=>{const evidence=view.submissions.find(s=>s.taskId===t.id);return [button(t.title,{action:'navigate',view:'task',taskId:t.id},{secondary:true}),tag(t.status),duration(t.startedAt,t.completedAt),esc(evidence?.delivery?.at(-1)?.result||'Not delivered')];}))+view.submissions.map(s=>details(s.taskId+' evidence',json(s))).join(''));
 if(view.decisions.some(d=>d.status==='PENDING'))out+=section('Decisions',button('Open pending decisions',{action:'navigate',view:'decisions'}));
 if(w.humanAcceptance&&!w.ownerAcceptedAt&&hasTasks&&view.tasks.filter(t=>t.approved&&!t.parentId).every(t=>t.status==='COMPLETED'))out+=command('Accept workflow','workflow.accept',{id:w.id});
 return out;
}
async function handle(ctx,m){
 const id=ctx.state.requestId,v=m.values||{};
 switch(m.action){
 case 'createRequest':{const result=await ctx.command('request.create',{title:v.title,description:v.description});ctx.state.requestId=result.workflow.id;return true;}
 case 'discussRequest':await ctx.command('request.discuss',{id,content:v.content,rejectedAlternatives:lines(v.rejectedAlternatives)});return true;
 case 'authorizeRequest':if(await ctx.vscode.window.showWarningMessage('Authorize source changes for this exact proposal?','Authorize')!=='Authorize')return false;await ctx.command('request.authorize',{id,proposalId:m.proposalId});return true;
 case 'authorizeDirect':{
  const paths=lines(v.paths);if(!paths.length)throw Error('Supply intended repository-relative source paths.');
  const p={solution:v.solution,expectedOutcome:v.expectedOutcome,tasks:[{title:v.title,description:v.solution,scope:{writes:paths.map(path=>({repoId:v.repoId,path})),resources:[]},deliverables:[v.deliverable],acceptanceCriteria:[{id:'AC',description:v.criterion}],primaryAgent:v.primaryAgent,executionMode:'DIRECT',hostWorkAuthorized:!!v.hostWorkAuthorized}]};
  if(await ctx.vscode.window.showWarningMessage('Authorize this exact correction?','Authorize')!=='Authorize')return false;await ctx.command('request.authorize',{id,proposal:p,start:!!v.start});return true;
 }
 case 'closeRequest':if(await ctx.vscode.window.showWarningMessage('Close this request with findings and no implementation?','Close')!=='Close')return false;await ctx.command('request.close',{id,findings:v.findings,ownerAccepted:!!v.ownerAccepted});return true;
 default:return false;
 }
}
module.exports={render,handle};
