const {esc,button,command,table,section,details,form,field,select,checkbox,tag,heading,tabs}=require('../core.cjs');
const choices=values=>values.map(value=>({value,label:value}));
const list=value=>String(value??'').split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
const numeric=(value,label,min=0)=>{const n=Number(value);if(String(value).trim()===''||!Number.isSafeInteger(n)||n<min)throw Error(label+' must be an integer of at least '+min);return n;};
const required=(value,label)=>{const s=String(value??'').trim();if(!s)throw Error(label+' is required');return s;};
const cancel=()=>button('Cancel changes',{action:'settingsCancel'},{secondary:true});
const editable=(message,body,label='Save')=>form(message,body,label,cancel());
const pick=(label,action,id,secondary=true)=>button(label,{action,id},{secondary});
const modes=choices(['development','test','production']);
const envs=choices(['development','test']);
const editList=(label,name,values=[])=>field(label+' (one per line)',name,values.join('\n'),{multiline:true});
const diagnostic=(diag)=>!diag?'Not checked':diag.available?'Available':diag.reason||'Unavailable';

async function repoEditor(ctx,config){
 const row=r=>editable({action:'saveRepository',id:r.id},
  field('Repository ID','id',r.id,{readonly:!!r.id})+field('Absolute local path','path',r.path)+
  select('Repository kind','kind',choices(['project','reference']),r.kind)+field('Approved baseline (commit)','baseline',r.baseline)+
  field('Git branch','branch',r.git.branch)+field('Approved remote','remote',r.git.remote)+
  checkbox('Push after approved commit','autoPush',r.git.autoPush)+checkbox('Push triggers production release','pushTriggersProduction',r.git.pushTriggersProduction),'Save repository');
 return section('Project',editable({action:'saveProjectName'},field('Project name','name',config.name)))+
  section('Repositories',config.repositories.map(r=>details(r.id+' · '+r.kind,row(r)+pick('Remove repository','removeRepository',r.id),r.id)).join('')+
  details('Add repository',row({id:'',path:'',kind:'project',baseline:'',git:{branch:'',remote:'',autoPush:false}}))+
  '<p class="muted">Reference repositories are read-only. Use the existing branch and an approved source baseline; Factory does not provision repositories.</p>');
}

async function serviceEditor(ctx,config){
 const current=ctx.state.serviceDiagnostics;
 const diagnostics=current||[];
 const selected=ctx.state.diagnosticEnvironment||config.execution.environment||'development';
 const checkForm=form({action:'checkCredentials'},select('Environment','environment',envs,selected),'Check credential references');
 const row=s=>editable({action:'saveService',id:s.id},field('Service ID','id',s.id,{readonly:!!s.id})+field('Name','name',s.name)+
  select('Environment','environment',modes,s.environment)+field('Prepared endpoint','endpoint',s.endpoint),'Save service');
 const credentialForm=(s,c)=>editable({action:'saveCredential',serviceId:s.id,key:c.configKey},select('Credential mechanism','mechanism',choices(['environment','secret-tool','keychain',...(!['environment','secret-tool','keychain'].includes(c.mechanism)?[c.mechanism]:[])]),c.mechanism)+field('Reference name (not the value)','reference',c.reference)+field('Consumer configuration key','configKey',c.configKey),'Save reference');
 const services=config.services.map(s=>{
  const creds=s.credentials.map(c=>{
   const d=diagnostics.find(d=>d.serviceId===s.id&&d.configKey===c.configKey&&d.reference===c.reference&&d.mechanism===c.mechanism);
   return details(c.configKey+' · '+diagnostic(d),credentialForm(s,c)+button('Remove reference',{action:'removeCredential',serviceId:s.id,key:c.configKey},{secondary:true}),c.configKey);
  }).join('');
  const connectivity=ctx.state.serviceConnectivity?.[s.id];
  return details(s.name+' · '+s.environment,row(s)+
    '<h3>Credential references</h3>'+creds+details('Add reference',credentialForm(s,{mechanism:'environment',reference:'',configKey:''}))+
    '<div class="actions">'+button('Check host connectivity',{action:'checkConnectivity',id:s.id},{secondary:true})+pick('Remove service','removeService',s.id)+'</div>'+
    (connectivity?'<p>'+tag(connectivity.status)+' '+esc(connectivity.reason||connectivity.checkedAt)+'</p>':''),s.id);
 }).join('');
 return section('Prepared services',checkForm+
 '<p class="muted">Store actual values in the configured host credential manager. Production values are not available to ordinary sessions. Connectivity is a host TCP check, not a service installation or test of service internals.</p>'+
 services+details('Add service',row({id:'',name:'',environment:'development',endpoint:''})));
}

function executionEditor(config){
 const e=config.execution,l=config.language,p=config.policy;
 return section('Runtime and execution',editable({action:'saveExecution'},
  select('Ordinary execution environment','environment',envs,e.environment||'development')+
  field('Prepared worker image','workerImage',e.workerImage)+field('Worker capacity','capacity',e.capacity)+
  field('Session deadline (milliseconds)','deadlineMs',e.deadlineMs)+field('Maximum retries','maxRetries',e.maxRetries)+
  '<p class="muted">Capacity and ordinary session settings apply to subsequent launches. Image and environment changes require material revalidation.</p>'))+
  section('Documentation and communication',editable({action:'saveLanguage'},field('Documentation language','documentation',l.documentation)+field('Communication language','communication',l.communication)))+
  section('Review and delivery policy',editable({action:'savePolicy'},'<p>Independent code review is required.</p>'+checkbox('Require owner acceptance','requireOwnerAcceptance',p.requireOwnerAcceptance)+checkbox('Allow explicitly authorized host work','allowHostWork',p.allowHostWork)));
}

async function profilesEditor(ctx,config){
 const templates=await ctx.command('project.templates');
 const profile=config.profiles.find(p=>p.id===ctx.state.profileId)||config.profiles[0];
 ctx.state.profileId=profile?.id;
 const tabs=config.profiles.map(p=>pick(p.name+(p.enabled?'':' (disabled)'),'selectProfile',p.id,p.id!==profile?.id)).join('');
 let html=section('Agent profiles','<div class="actions">'+tabs+'</div>'+
  editable({action:'createProfile'},select('Template','templateId',templates.map(t=>({value:t.id,label:t.name})),templates[0]?.id)+field('New profile name (optional)','name',''),'Create profile'));
 if(!profile)return html;
 const builtins=[...new Set([...templates.flatMap(t=>t.skills),...profile.skills.filter(k=>k.startsWith('builtin:'))])];
 const selectedSkills=builtins.map(k=>'<label class="checkbox"><input type="checkbox" name="builtinSkills" data-kind="list" value="'+esc(k)+'" '+(profile.skills.includes(k)?'checked':'')+'>'+esc(k)+'</label>').join('');
 const context=profile.role==='planning'||profile.role==='coordinator'?choices(['host']):choices(['host','container']);
 html+=section(profile.name,
  '<p>'+esc(profile.role)+' · Template: '+esc(profile.templateId)+' · '+esc(profile.id)+'</p>'+
  editable({action:'saveProfile',id:profile.id},field('Name','name',profile.name)+checkbox('Enabled','enabled',profile.enabled)+
   field('Description','description',profile.description,{multiline:true})+field('Model','model',profile.model)+
   select('Execution context','executionContext',context,profile.executionContext)+editList('Responsibilities','responsibilities',profile.responsibilities)+
   field('Session deadline (milliseconds)','deadlineMs',profile.limits.deadlineMs)+field('Maximum retries','maxRetries',profile.limits.maxRetries)+
   '<h3>Skills</h3>'+selectedSkills+editList('Additional project skill references','projectSkills',profile.skills.filter(x=>!x.startsWith('builtin:')))+
   editList('Tool preferences','toolPreferences',profile.toolPreferences)+
   field('Full system prompt','systemPrompt',profile.systemPrompt,{multiline:true})+
   '<p class="muted">Save changes before previewing. Existing sessions keep their original settings.</p>','Save profile')+
   pick('Reset full prompt to template','resetPrompt',profile.id));
 const [tasks,requests]=await Promise.all([ctx.command('task.list'),ctx.command('request.list')]);
 html+=section('Effective context preview','<p class="muted">Preview saved configuration and selected work, not an active session. Attempt-specific instructions, context and actual execution details are available in Agents &amp; Logs.</p>'+form({action:'previewProfile',id:profile.id},
   select('Work context','contextId',[{value:'',label:'Profile only'},...tasks.map(t=>({value:'task:'+t.id,label:'Task · '+t.id+' · '+t.title})),...requests.map(r=>({value:'request:'+r.id,label:'Work Request · '+r.title}))],ctx.state.previewContextId||''),'Preview saved profile'));
 const preview=ctx.state.settingsPreview;
 if(preview?.profile.id===profile.id){
  const block=(title,value)=>details(title,'<pre>'+esc(typeof value==='string'?value:JSON.stringify(value,null,2))+'</pre>');
  html+=section('Saved effective instructions',block('Full system prompt',preview.systemPrompt)+
   preview.skills.map(s=>block(s.reference,s.instructions||'Project skill reference')).join('')+
   block('Profile',preview.profile)+block('Project context',preview.project)+
   (preview.savedTask?block('Saved task definition',preview.savedTask):'')+
   (preview.savedRequest?block('Saved Work Request context',preview.savedRequest):'')+
   block('Engine protocol preview (attempt details assigned at launch)',preview.protocol));
 }
 return html;
}

async function render(ctx){
 const config=await ctx.command('project.get');
 const validation=await ctx.command('project.validate');
 const names=['Project','Services','Agent profiles','Execution'];
 const active=names.includes(ctx.state.settingsTab)?ctx.state.settingsTab:'Project';
 ctx.state.settingsTab=active;
 let html=heading('Settings','settings',esc(config.name))+tabs('Settings',names.map(t=>[t,{action:'settingsTab',id:t}]),active);
 if(validation.length)html+=section('Configuration prerequisites',table(['Subject','Issue'],validation.map(i=>[esc(i.subject||'Project'),esc(i.message)])));
 if(ctx.state.pendingMaterial){
  const workflows=await ctx.command('workflow.list');
  return html+section('Material change awaiting safe revalidation','<p>Settle affected executions and pause affected active workflows before retrying. Existing settings are unchanged. Retry or discard the pending change before editing other settings.</p>'+
   workflows.filter(w=>w.status==='ACTIVE').map(w=>command('Pause '+w.title,'workflow.pause',{id:w.id})).join('')+
   button('Retry pending change',{action:'retryMaterial'})+button('Discard pending change',{action:'discardMaterial'},{secondary:true}));
 }
 if(active==='Project')html+=await repoEditor(ctx,config);
 else if(active==='Services')html+=await serviceEditor(ctx,config);
 else if(active==='Agent profiles')html+=await profilesEditor(ctx,config);
 else html+=executionEditor(config);
 return html;
}

// The engine computes exact affected identities. Avoid guessing or broadly invalidating tasks.
// An empty authorization list cannot approve any actual task; it obtains the exact required IDs.
async function saveConfig(ctx,patch){
 try{
  await ctx.command('project.configure',patch);
  ctx.state.pendingMaterial=undefined;
  return;
 }catch(error){
  if(!/Settle affected work and revalidate prerequisites/.test(error.message))throw error;
 }
 ctx.state.pendingMaterial=patch;
 try{
  await ctx.command('project.configure',{...patch,revalidation:{taskIds:[],reason:'Owner requested settings update'}});
  ctx.state.pendingMaterial=undefined;
 }catch(error){
  const m=error.message.match(/^Confirm affected task IDs: (.+)$/);
  if(!m){ctx.state.dirty=false;await ctx.refresh();throw error;}
  const taskIds=m[1].split(',').map(x=>x.trim()).filter(Boolean);
  const tasks=await ctx.command('task.list');
  const labels=taskIds.map(id=>id+' · '+(tasks.find(t=>t.id===id)?.title||'Task'));
  const answer=await ctx.vscode.window.showWarningMessage('Revalidate affected tasks: '+labels.join('; ')+'. Existing evidence may be invalidated.',{modal:true},'Apply and revalidate');
  if(answer!=='Apply and revalidate')return;
  const reason=await ctx.vscode.window.showInputBox({prompt:'Reason for material settings change',validateInput:s=>s.trim()?undefined:'Required'});
  if(!reason?.trim())return;
  try{await ctx.command('project.configure',{...patch,revalidation:{taskIds,reason:reason.trim()}});}
  catch(error){ctx.state.dirty=false;await ctx.refresh();throw error;}
  ctx.state.pendingMaterial=undefined;
 }
}
const replace=(items,id,item)=>id?items.map(x=>x.id===id?item:x):[...items,item];
async function confirm(ctx,label){return await ctx.vscode.window.showWarningMessage(label,{modal:true},'Remove')==='Remove';}

async function handle(ctx,msg){
 const v=msg.values||{};
 if(msg.action==='settingsTab'){ctx.state.settingsTab=msg.id;return true;}
 if(msg.action==='selectProfile'){ctx.state.profileId=msg.id;ctx.state.settingsPreview=undefined;return true;}
 if(msg.action==='settingsCancel')return true;
 if(msg.action==='discardMaterial'){ctx.state.pendingMaterial=undefined;return true;}
 if(msg.action==='retryMaterial'){if(ctx.state.pendingMaterial)await saveConfig(ctx,ctx.state.pendingMaterial);return true;}
 if(msg.action==='saveProjectName'){await saveConfig(ctx,{name:required(v.name,'Project name')});return true;}
 if(msg.action==='saveExecution'){
  await saveConfig(ctx,{execution:{environment:v.environment,workerImage:String(v.workerImage||'').trim(),capacity:numeric(v.capacity,'Capacity',1),deadlineMs:numeric(v.deadlineMs,'Deadline',1),maxRetries:numeric(v.maxRetries,'Retries')}});return true;
 }
 if(msg.action==='saveLanguage'){await saveConfig(ctx,{language:{documentation:required(v.documentation,'Documentation language'),communication:required(v.communication,'Communication language')}});return true;}
 if(msg.action==='savePolicy'){await saveConfig(ctx,{policy:{independentReview:true,requireOwnerAcceptance:!!v.requireOwnerAcceptance,allowHostWork:!!v.allowHostWork}});return true;}
 if(msg.action==='checkCredentials'){
  ctx.state.diagnosticEnvironment=v.environment;ctx.state.serviceDiagnostics=await ctx.command('service.diagnostics',{environment:v.environment});return true;
 }
 if(msg.action==='checkConnectivity'){
  ctx.state.serviceConnectivity??={};ctx.state.serviceConnectivity[msg.id]=await ctx.command('service.connectivity',{serviceId:msg.id});return true;
 }
 if(['saveRepository','removeRepository','saveService','removeService','saveCredential','removeCredential'].includes(msg.action)){
  const config=await ctx.command('project.get');
  if(msg.action==='saveRepository'){
   const id=required(v.id,'Repository ID');
   const r={id,path:required(v.path,'Local repository path'),kind:v.kind,baseline:required(v.baseline,'Approved baseline'),git:{branch:String(v.branch||'').trim(),remote:String(v.remote||'').trim(),autoPush:v.kind==='project'&&!!v.autoPush,pushTriggersProduction:!!v.pushTriggersProduction}};
   await saveConfig(ctx,{repositories:replace(config.repositories,msg.id,r)});
  }else if(msg.action==='removeRepository'){
   if(await confirm(ctx,'Remove repository reference '+msg.id+'? No files are deleted.'))await saveConfig(ctx,{repositories:config.repositories.filter(x=>x.id!==msg.id)});
  }else if(msg.action==='saveService'){
   const prior=config.services.find(s=>s.id===msg.id);
   const s={id:required(v.id,'Service ID'),name:required(v.name,'Service name'),environment:v.environment,endpoint:required(v.endpoint,'Prepared endpoint'),credentials:prior?.credentials||[]};
   await saveConfig(ctx,{services:replace(config.services,msg.id,s)});ctx.state.serviceDiagnostics=undefined;ctx.state.serviceConnectivity=undefined;
  }else if(msg.action==='removeService'){
   if(await confirm(ctx,'Remove service reference '+msg.id+'? The service itself is not modified.'))await saveConfig(ctx,{services:config.services.filter(x=>x.id!==msg.id)});
   ctx.state.serviceDiagnostics=undefined;ctx.state.serviceConnectivity=undefined;
  }else{
   const service=config.services.find(s=>s.id===msg.serviceId);
   if(!service)throw Error('Service no longer exists');
   if(msg.action==='saveCredential'){
    const c={mechanism:v.mechanism,reference:required(v.reference,'Credential reference name'),configKey:required(v.configKey,'Consumer configuration key')};
    service.credentials=msg.key?service.credentials.map(x=>x.configKey===msg.key?c:x):[...service.credentials,c];
   }else{
    if(!await confirm(ctx,'Remove credential reference '+msg.key+'? The host credential is not deleted.'))return true;
    service.credentials=service.credentials.filter(x=>x.configKey!==msg.key);
   }
   await saveConfig(ctx,{services:config.services});ctx.state.serviceDiagnostics=undefined;
  }
  return true;
 }
 if(msg.action==='createProfile'){
  const profile=await ctx.command('project.createProfile',{templateId:v.templateId,overrides:v.name?.trim()?{name:v.name.trim()}:{}});
  ctx.state.profileId=profile.id;ctx.state.settingsPreview=undefined;return true;
 }
 if(msg.action==='saveProfile'){
  await ctx.command('project.saveProfile',{id:msg.id,patch:{name:required(v.name,'Profile name'),description:String(v.description||''),model:required(v.model,'Model'),systemPrompt:required(v.systemPrompt,'System prompt'),executionContext:v.executionContext,responsibilities:list(v.responsibilities),skills:[...new Set([...(v.builtinSkills||[]),...list(v.projectSkills)])],toolPreferences:list(v.toolPreferences),limits:{deadlineMs:numeric(v.deadlineMs,'Deadline',1),maxRetries:numeric(v.maxRetries,'Retries')},enabled:!!v.enabled}});
  ctx.state.settingsPreview=undefined;return true;
 }
 if(msg.action==='resetPrompt'){
  if(await ctx.vscode.window.showWarningMessage('Replace this profile’s full system prompt with its template prompt?',{modal:true},'Reset')==='Reset'){
   await ctx.command('project.resetPrompt',{id:msg.id});ctx.state.settingsPreview=undefined;
  }
  return true;
 }
 if(msg.action==='previewProfile'){
  const contextId=v.contextId||'';
  const task=contextId.startsWith('task:')?await ctx.command('task.get',{id:contextId.slice(5)}):undefined;
  const request=contextId.startsWith('request:')?await ctx.command('request.get',{id:contextId.slice(8)}):undefined;
  const preview=await ctx.command('project.preview',{id:msg.id,context:task?{taskId:task.id,title:task.title,description:task.description,references:task.references}:{}});
  ctx.state.previewContextId=contextId;
  ctx.state.settingsPreview={...preview,...(task?{savedTask:task}:{}),...(request?{savedRequest:{
   workflow:request.workflow,conversation:request.conversation,
   priorFindings:request.reports.filter(r=>['report_progress','propose_work'].includes(r.action)),
   ownerDecisions:request.decisions,authorizedTasks:request.tasks.filter(t=>t.approved)
  }}:{})};
  return true;
 }
 return false;
}
module.exports={render,handle};
