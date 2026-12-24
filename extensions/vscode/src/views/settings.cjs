const {esc,icon,details,form,field,select,tag,heading,tabs}=require('../core.cjs');
const {act,run,press,card,banner,page,muted,note,mono,check,editForm,pill,open}=require('../ui/parts.cjs');
const choices=values=>values.map(value=>Array.isArray(value)?{value:value[0],label:value[1]}:{value,label:value});
const list=value=>String(value??'').split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
const numeric=(value,label,min=0)=>{const n=Number(value);if(String(value).trim()===''||!Number.isSafeInteger(n)||n<min)throw Error(label+' must be a whole number of at least '+min);return n;};
/** The engine stores milliseconds; people read and write minutes. */
const minutes=value=>{const ms=Math.round(Number(value)*60000);if(String(value).trim()===''||!Number.isSafeInteger(ms)||ms<1)throw Error('Longest run must be a number of minutes above 0');return ms;};
const required=(value,label)=>{const s=String(value??'').trim();if(!s)throw Error(label+' is required');return s;};
const names=['Project','Services','Agent profiles','Execution'];
const envs=choices(['development','test']);
const many=(label,name,values=[])=>field(label+', one per line',name,values.join('\n'),{multiline:true});
const help=(html,text)=>html.replace(/<\/label>$/,()=>'<small>'+esc(text)+'</small></label>');
const grid=(...fields)=>'<div class="grid">'+fields.join('')+'</div>';
const limits=x=>grid(field('Longest run, in minutes','deadline',x.deadlineMs/60000),field('Retries after a failure','maxRetries',x.maxRetries));

function projectTab(config,issues){
 const fields=r=>grid(...(r.id?[]:[field('Short ID','id')]),field('Folder on this computer','path',r.path),select('Agents may','kind',choices([['project','Change it (project)'],['reference','Only read it (reference)']]),r.kind),
   help(field('Approved baseline commit','baseline',r.baseline),r.kind==='reference'?'Agents read this commit.':'Work starts from this commit.'),field('Branch','branch',r.git.branch),help(field('Remote','remote',r.git.remote),'Leave empty to keep commits on this computer.'))+
  check('Push after each approved commit','autoPush',r.git.autoPush,'Needs a remote and a branch. Not used for a reference.')+check('A push releases to production','pushTriggersProduction',r.git.pushTriggersProduction,'Turn this on if your pipeline deploys from this branch.');
 return card('Project',editForm({action:'saveProjectName'},field('Project name','name',config.name)))+
  config.repositories.map(r=>{
   const missing=issues.filter(i=>i.subject===r.id);
   return card(r.id,missing.map(i=>'<p class="on-block">'+esc(i.message)+'</p>').join('')+editForm({action:'saveRepository',id:r.id},'<input type="hidden" name="id" value="'+esc(r.id)+'">'+fields(r),{label:'Save repository'})+
    '<div class="actions">'+act('Remove from this project',{action:'removeRepository',id:r.id},{kind:'danger'})+'</div>',{key:'repository '+r.id,right:r.kind==='project'?pill('done','play','Agents change this'):pill('queue','eye','Read-only reference')});
  }).join('')+
  card('Add a repository',note('Use a folder that already exists. Factory does not create or delete repositories.')+details('New repository',form({action:'saveRepository',id:''},fields({id:'',path:'',kind:'project',baseline:'',git:{branch:'',remote:'',autoPush:false}}),'Add repository')));
}

function servicesTab(ctx,config){
 const known=ctx.state.serviceDiagnostics,env=ctx.state.diagnosticEnvironment||config.execution.environment||'development';
 const mechanisms=[['environment','Environment variable'],['secret-tool','Linux secret store (secret-tool)'],['keychain','macOS keychain']];
 const serviceForm=(s,label)=>form({action:'saveService',id:s.id},(s.id?'<input type="hidden" name="id" value="'+esc(s.id)+'">':'')+grid(...(s.id?[]:[field('Short ID','id')]),field('Name','name',s.name),field('Address','endpoint',s.endpoint),select('Environment','environment',choices(['development','test','production']),s.environment)),label);
 const passwordForm=(s,c,label)=>form({action:'saveCredential',serviceId:s.id,key:c.configKey},grid(select('Kept in','mechanism',choices([...mechanisms,...(mechanisms.some(m=>m[0]===c.mechanism)?[]:[[c.mechanism,c.mechanism]])]),c.mechanism),help(field('Its name there','reference',c.reference),'The name only, never the value.'),field('Name the agent sees','configKey',c.configKey)),label);
 const state=(s,c)=>{const d=known?.find(d=>d.serviceId===s.id&&d.configKey===c.configKey&&d.reference===c.reference&&d.mechanism===c.mechanism);return !d?muted('Not checked'):d.available?pill('done','check','Found'):pill('block','cross',d.reason||'Not found');};
 return card('Passwords and keys',note('Enter names only. The value stays where you keep it on this computer and is never stored here. Ordinary runs never receive production values.')+form({action:'checkCredentials'},select('Environment','environment',envs,env),'Check that they can be found'))+
  config.services.map(s=>{const c=ctx.state.serviceConnectivity?.[s.id];return card(s.name,'<p>'+mono(s.endpoint)+' '+muted(s.environment)+'</p>'+
   (c?'<p>'+pill(...({PASS:['done','check','Reachable'],BLOCKED:['block','cross','Not reachable']}[c.status]||['queue','dash',c.status]))+' '+esc(c.reason||'')+' '+muted('Checked from this computer')+'</p>':'')+
   s.credentials.map(x=>'<div class="choice" data-key="'+esc(x.configKey)+'"><strong class="mono">'+esc(x.configKey)+'</strong>'+state(s,x)+'</div>'+details('Change '+x.configKey,passwordForm(s,x,'Save')+act('Remove this reference',{action:'removeCredential',serviceId:s.id,key:x.configKey},{kind:'danger'}))).join('')+
   details('Add a password or key',passwordForm(s,{mechanism:'environment',reference:'',configKey:''},'Add'))+details('Edit service',serviceForm(s,'Save service'),'edit')+
   '<div class="actions">'+act('Check connection',{action:'checkConnectivity',id:s.id})+act('Remove',{action:'removeService',id:s.id},{kind:'danger'})+'</div>',{key:'service '+s.id,right:muted(s.id)});}).join('')+
  card('Add a service',note('A service must already run. Factory does not install or start it.')+details('New service',serviceForm({id:'',name:'',environment:'development',endpoint:''},'Add service')));
}

function executionTab(ctx,config){
 const e=config.execution,l=config.language,p=config.policy,used=ctx.state.overview?.slots?.used;
 return card('Where and how agents run',editForm({action:'saveExecution'},grid(help(field('Agents working at the same time','capacity',e.capacity),'Planning and the coordinator do not use a slot.'),help(field('Prepared worker image','workerImage',e.workerImage),'A change asks you to confirm the tasks it affects.'),help(select('Environment','environment',envs,e.environment||'development'),'Agents only see services of this environment. A change asks you to confirm the tasks it affects.'))+limits(e),{hint:'Changes apply to runs that start after you save.'}),{right:used===undefined?'':muted(used+' of '+e.capacity+' slots in use')})+
  '<div class="pair">'+card('Before work is delivered',editForm({action:'savePolicy'},'<div class="choice"><span><b>A second agent reviews every code change</b></span>'+pill('done','check','Always on')+'</div>'+check('I accept every task myself','requireOwnerAcceptance',p.requireOwnerAcceptance,'Off: only tasks that ask for it wait for you.')+check('Allow work outside the container','allowHostWork',p.allowHostWork,'Each task still has to be permitted separately.')))+
  card('Languages',editForm({action:'saveLanguage'},field('Documentation','documentation',l.documentation)+field('Messages to you','communication',l.communication)))+'</div>';
}

const looks={planning:['review','plan'],coordinator:['teal','decisions'],development:['build','play'],devops:['pink','settings'],'code-review':['review','eye'],'test-qa':['done','check'],'security-review':['block','decisions']};
async function profilesTab(ctx,config){
 const [templates,tasks,requests]=await Promise.all([ctx.command('project.templates'),ctx.command('task.list'),ctx.command('request.list')]);
 const profile=config.profiles.find(p=>p.id===ctx.state.profileId)||config.profiles[0];
 ctx.state.profileId=profile?.id;
 const place=p=>p.executionContext==='host'?'This computer':'Container';
 const left=card('Profiles','<div class="menu">'+config.profiles.map(p=>{const [tone,name]=looks[p.role]||['queue','agents'];return '<button type="button" class="item" data-key="'+esc(p.id)+'" data-message="'+esc(JSON.stringify(open('settings',{settingsTab:'Agent profiles',profileId:p.id})))+'"'+(p.id===profile?.id?' aria-current="true"':'')+'><span class="tile small '+(p.enabled?tone:'queue')+'">'+icon(name,17)+'</span><span class="grow">'+esc(p.name)+'<small>'+(p.enabled?'':'Off, ')+place(p)+'</small></span></button>';}).join('')+'</div>')+
  card('New profile',form({action:'createProfile'},select('Start from','templateId',templates.map(t=>({value:t.id,label:t.name})),templates[0]?.id)+field('Name, optional','name'),'Create profile'));
 if(!profile)return left;
 const builtins=[...new Set([...templates.flatMap(t=>t.skills),...profile.skills.filter(k=>k.startsWith('builtin:'))])];
 const about={'task-protocol':'Reads work and submits results.','project-delivery':'Stays inside the approved scope.','targeted-verification':'Runs checks that fit the change.','independent-review':'Reviews work it did not write.'};
 const contexts=['planning','coordinator'].includes(profile.role)?[['host','This computer']]:[['container','Container'],['host','This computer']];
 let right=card(profile.name,editForm({action:'saveProfile',id:profile.id},
  check('Enabled','enabled',profile.enabled,'A disabled profile gets no new work.')+grid(field('Name','name',profile.name),field('Model','model',profile.model),select('Runs in','executionContext',choices(contexts),profile.executionContext))+field('What it is for','description',profile.description,{multiline:true})+limits(profile.limits)+
  '<h3>Instructions</h3><div class="prompt">'+field('Full system prompt','systemPrompt',profile.systemPrompt,{multiline:true})+'</div>'+many('Responsibilities','responsibilities',profile.responsibilities)+
  '<h3>Skills</h3><div class="grid">'+builtins.map(k=>{const id=k.replace('builtin:','');return check(id.replaceAll('-',' ').replace(/^./,c=>c.toUpperCase()),'builtinSkills',profile.skills.includes(k),about[id]||'',k);}).join('')+'</div>'+grid(many('Skills from your project','projectSkills',profile.skills.filter(x=>!x.startsWith('builtin:'))),many('Tool preferences','toolPreferences',profile.toolPreferences)),
  {label:'Save profile',hint:'Running sessions keep the settings they started with.'}),{key:'profile',right:act('Reset instructions to the template',{action:'resetPrompt',id:profile.id})});
 const preview=ctx.state.settingsPreview,block=(title,value)=>details(title,'<pre>'+esc(typeof value==='string'?value:JSON.stringify(value,null,2))+'</pre>');
 right+=card('See what the agent receives',note('Shows the saved profile together with the work you choose. What a run really received is recorded in Agents & Logs.')+form({action:'previewProfile',id:profile.id},select('For','contextId',[{value:'',label:'Profile only'},...tasks.map(t=>({value:'task:'+t.id,label:'Task: '+t.title})),...requests.map(r=>({value:'request:'+r.id,label:'Request: '+r.title}))],ctx.state.previewContextId||''),'Show preview')+
  (preview?.profile.id===profile.id?block('Full system prompt',preview.systemPrompt)+preview.skills.map(s=>block(s.reference,s.instructions||'Project skill reference')).join('')+block('Profile',preview.profile)+block('Project context',preview.project)+(preview.savedTask?block('Saved task definition',preview.savedTask):'')+(preview.savedRequest?block('Saved work request',preview.savedRequest):'')+block('Engine instructions (run details are added at the start)',preview.protocol):''),{key:'preview'});
 return '<div class="wide listed"><div>'+left+'</div><div>'+right+'</div></div>';
}

/** Where an issue is corrected. */
const tabOf=i=>({WORKER_IMAGE_REQUIRED:'Execution',NO_ENABLED_PROFILE:'Agent profiles'})[i.code]||'Project';
async function material(ctx,config){
 const patch=ctx.state.pendingMaterial,affected=ctx.state.pendingTasks;
 const changes=[...['environment','workerImage'].filter(k=>patch.execution&&patch.execution[k]!==config.execution[k]).map(k=>'<li>'+(k==='workerImage'?'Worker image':'Environment')+': '+mono(config.execution[k]||'none')+' to '+mono(patch.execution[k]||'none')+'</li>'),...(patch.repositories?['<li>Repositories</li>']:[]),...(patch.services?['<li>Services</li>']:[])].join('');
 const discard=act('Keep the old settings',{action:'discardMaterial'});
 if(affected){
  const tasks=await ctx.command('task.list');
  return card('This change affects '+affected.length+(affected.length===1?' task':' tasks'),'<ul>'+changes+'</ul>'+note('Their prerequisites are checked again with the new settings. Evidence they already have may no longer count.')+affected.map(id=>{const t=tasks.find(t=>t.id===id);return '<div class="choice" data-key="'+esc(id)+'"><strong>'+esc(t?.title||id)+'</strong>'+(t?tag(t.status):'')+'</div>';}).join('')+
   form({action:'applyMaterial'},field('Why is this change needed?','reason'),'Apply and check again',discard),{key:'material'});
 }
 const workflows=await ctx.command('workflow.list');
 return card('Your change is waiting','<ul>'+changes+'</ul>'+note('It affects work that is in progress. Pause that work and let its runs end, then try again. Nothing has been changed yet.')+'<div class="actions">'+workflows.filter(w=>w.status==='ACTIVE').map(w=>run('Pause '+w.title,'workflow.pause',{id:w.id},{icon:'pause'})).join('')+act('Try again',{action:'retryMaterial'},{kind:'primary'})+discard+'</div>',{key:'material'});
}
async function render(ctx){
 const [config,issues]=await Promise.all([ctx.command('project.get'),ctx.command('project.validate')]);
 const active=names.includes(ctx.state.settingsTab)?ctx.state.settingsTab:names[0];
 ctx.state.settingsTab=active;
 let html=tabs('Settings',names.map(t=>[t,open('settings',{settingsTab:t})]),active);
 if(issues.length)html+=banner('block','decisions',issues.length+(issues.length===1?' thing':' things')+' to fix before new work can start',issues.map(i=>'<p>'+esc((i.subject?i.subject+': ':'')+i.message)+'.</p>').join(''),[...new Set(issues.map(tabOf))].filter(t=>t!==active).map(t=>act('Open '+t,open('settings',{settingsTab:t}))).join(''),'issues');
 html+=ctx.state.pendingMaterial?await material(ctx,config):active==='Project'?projectTab(config,issues):active==='Services'?servicesTab(ctx,config):active==='Agent profiles'?await profilesTab(ctx,config):executionTab(ctx,config);
 return page(heading('Settings','settings',esc(config.name)),'',html);
}

const affectedBy=error=>error.message.match(/^Confirm affected task IDs: (.+)$/)?.[1].split(',').map(x=>x.trim()).filter(Boolean);
/** The engine names the exact affected tasks. An empty authorization approves none of them; it only obtains the list. */
async function saveConfig(ctx,patch){
 ctx.state.pendingTasks=undefined;
 try{await ctx.command('project.configure',patch);ctx.state.pendingMaterial=undefined;return;}
 catch(error){if(!/Settle affected work and revalidate prerequisites/.test(error.message))throw error;}
 ctx.state.pendingMaterial=patch;
 await confirmMaterial(ctx,{taskIds:[],reason:'Owner requested settings update'});
}
const applyMaterial=(ctx,reason)=>ctx.state.pendingMaterial&&confirmMaterial(ctx,{taskIds:ctx.state.pendingTasks||[],reason},true);
async function confirmMaterial(ctx,revalidation,shown=false){
 try{await ctx.command('project.configure',{...ctx.state.pendingMaterial,revalidation});ctx.state.pendingMaterial=ctx.state.pendingTasks=undefined;}
 catch(error){
  ctx.state.pendingTasks=affectedBy(error);
  if(ctx.state.pendingTasks&&!shown)return;
  ctx.state.dirty=false;await ctx.refresh();
  throw ctx.state.pendingTasks?Error('The affected tasks have changed. Check the list and confirm again.'):error;
 }
}
const replace=(items,id,item)=>id?items.map(x=>x.id===id?item:x):[...items,item];
async function confirm(ctx,label){return await ctx.vscode.window.showWarningMessage(label,{modal:true},'Remove')==='Remove';}

async function handle(ctx,msg){
 const v=msg.values||{};
 if(msg.action==='discardMaterial'){ctx.state.pendingMaterial=ctx.state.pendingTasks=undefined;return true;}
 if(msg.action==='applyMaterial'){await applyMaterial(ctx,required(v.reason,'A reason'));return true;}
 if(msg.action==='retryMaterial'){if(ctx.state.pendingMaterial)await saveConfig(ctx,ctx.state.pendingMaterial);return true;}
 if(msg.action==='saveProjectName'){await saveConfig(ctx,{name:required(v.name,'Project name')});return true;}
 if(msg.action==='saveExecution'){
  await saveConfig(ctx,{execution:{environment:v.environment,workerImage:String(v.workerImage||'').trim(),capacity:numeric(v.capacity,'Capacity',1),deadlineMs:minutes(v.deadline),maxRetries:numeric(v.maxRetries,'Retries')}});return true;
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
   if(await confirm(ctx,'Remove '+msg.id+' from this project? Its folder is not touched.'))await saveConfig(ctx,{repositories:config.repositories.filter(x=>x.id!==msg.id)});
  }else if(msg.action==='saveService'){
   const prior=config.services.find(s=>s.id===msg.id);
   const s={id:required(v.id,'Service ID'),name:required(v.name,'Service name'),environment:v.environment,endpoint:required(v.endpoint,'Prepared endpoint'),credentials:prior?.credentials||[]};
   await saveConfig(ctx,{services:replace(config.services,msg.id,s)});ctx.state.serviceDiagnostics=undefined;ctx.state.serviceConnectivity=undefined;
  }else if(msg.action==='removeService'){
   if(await confirm(ctx,'Remove '+msg.id+' from this project? The service itself is not touched.'))await saveConfig(ctx,{services:config.services.filter(x=>x.id!==msg.id)});
   ctx.state.serviceDiagnostics=undefined;ctx.state.serviceConnectivity=undefined;
  }else{
   const service=config.services.find(s=>s.id===msg.serviceId);
   if(!service)throw Error('Service no longer exists');
   if(msg.action==='saveCredential'){
    const c={mechanism:v.mechanism,reference:required(v.reference,'Credential reference name'),configKey:required(v.configKey,'Consumer configuration key')};
    service.credentials=msg.key?service.credentials.map(x=>x.configKey===msg.key?c:x):[...service.credentials,c];
   }else{
    if(!await confirm(ctx,'Remove the reference to '+msg.key+'? The stored password is not deleted.'))return true;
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
  await ctx.command('project.saveProfile',{id:msg.id,patch:{name:required(v.name,'Profile name'),description:String(v.description||''),model:required(v.model,'Model'),systemPrompt:required(v.systemPrompt,'System prompt'),executionContext:v.executionContext,responsibilities:list(v.responsibilities),skills:[...new Set([...(v.builtinSkills||[]),...list(v.projectSkills)])],toolPreferences:list(v.toolPreferences),limits:{deadlineMs:minutes(v.deadline),maxRetries:numeric(v.maxRetries,'Retries')},enabled:!!v.enabled}});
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
