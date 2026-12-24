const vscode=require('vscode');
const {randomBytes}=require('node:crypto');
const {readFileSync}=require('node:fs');
const {basename,join}=require('node:path');
const core=require('./core.cjs');
const {Client,esc}=core;
const navigation=[
 ['overview','Overview','dashboard'],['plan','Task Plan','checklist'],['requests','Work Requests','comment-discussion'],['decisions','Decisions','question'],['agents','Agents & Logs','output'],['reports','Reports','graph'],['settings','Settings','settings-gear']
];
let mainPanel,timer;
function load(view){
 switch(view){
 case 'overview':return require('./views/overview.cjs');
 case 'plan':return require('./views/plan.cjs');
 case 'task':return require('./views/task.cjs');
 case 'requests':case 'decisions':case 'agents':case 'reports':case 'settings':
  try{return require('./views/'+view+'.cjs');}catch(e){if(e.code==='MODULE_NOT_FOUND'&&e.message.includes('./views/'+view+'.cjs'))return undefined;throw e;}
 }
}
const css=readFileSync(join(__dirname,'ui','theme.css'),'utf8'),script=readFileSync(join(__dirname,'ui','page.js'),'utf8');
function document(nonce){
 const nav=navigation.map(([id,label])=>'<button type="button" data-view="'+id+'" data-message="'+core.data({action:'navigate',view:id})+'">'+core.icon(id)+esc(label)+'</button>').join('');
 return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'nonce-'+nonce+'\'; script-src \'nonce-'+nonce+'\'"><style nonce="'+nonce+'">'+css+'</style></head><body><nav aria-label="Factory">'+nav+'</nav><div class="refresh"><span id="refresh">Not refreshed</span><span id="busy" role="status"></span>'+core.button('Refresh',{action:'refresh'},{secondary:true})+'</div><div id="notice" role="status"></div><main><p class="muted">Reading local engine…</p></main><script nonce="'+nonce+'">'+script+'</script></body></html>';
}
/** Identifies what a page shows: expanded sections and the scroll position are remembered for each. */
const pageKey=s=>[s.view,...({task:[s.taskId],plan:[s.planId],requests:[s.requestId],settings:[s.settingsTab||'Project',s.settingsTab==='Agent Profiles'?s.profileId:undefined]})[s.view]||[]].filter(Boolean).join(':');
const kept=['settingsTab','agentFilter'];
function activate(context){
 const config=()=>{const c=vscode.workspace.getConfiguration('factory');return {cliPath:c.get('cliPath'),nodePath:c.get('nodePath'),dataHome:c.get('dataHome'),refreshSeconds:c.get('refreshSeconds',8)};};
 const client=new Client(config);
 const saved=context.workspaceState.get('factory.ui',{});
 const state={view:'overview',dirty:false,...saved.selected},memory=saved.sections||{};
 const remember=()=>void context.workspaceState.update('factory.ui',{selected:Object.fromEntries(kept.map(k=>[k,state[k]])),sections:memory});
 const emitter=new vscode.EventEmitter();
 const tree={onDidChangeTreeData:emitter.event,getChildren:()=>navigation,getTreeItem(entry){
  const [id,title,icon]=entry;const item=new vscode.TreeItem(title);
  item.iconPath=new vscode.ThemeIcon(icon);item.command={command:'factory.open',title:'Open '+title,arguments:[id]};
  const s=state.view==='overview'&&!state.dirty&&!state.navStale&&state.runtime?.state==='RUNNING'?state.navSummary:undefined;
  if(id==='overview')item.description=state.runtime?.state||'Unknown';
  if(s&&id==='plan')item.description=s.progress;
  if(s&&id==='decisions')item.description=String(s.decisions);
  if(s&&id==='agents')item.description=s.workers;
  return item;
 }};
 context.subscriptions.push(emitter,vscode.window.registerTreeDataProvider('factory.navigation',tree));
 let busy=false,rendering=false,generation=0,lastRefresh='',message,renderAgain=false,queued,ready=false,shown,resend=false;
 const notify=(text,error=false)=>{message={text,error};post({type:'notice',text,error});};
 const post=msg=>{if(ready)void mainPanel?.webview.postMessage(msg);};
 const ctx={
  vscode,client,command:(cmd,input)=>client.call(cmd,input),state,html:core,
  get view(){return state.view;},
  refresh:()=>refresh(true),
  navigate:(view,fields={})=>navigate(view,fields)
 };
 const setBusy=value=>{busy=value;post({type:'busy',busy});};
 const navOf=()=>state.view==='task'?'plan':state.view;
 /** The page changes only what differs. The last content is kept for a page that starts (again) later. */
 function show(body,auto){
  const view=pageKey(state);
  if(auto&&!resend&&shown?.view===view&&shown.body===body){shown.text=lastRefresh;post({type:'refresh',text:lastRefresh});return;}
  shown={type:'body',view,nav:navOf(),body,text:lastRefresh};resend=false;post({...shown,auto});
 }
 /** Edits were saved or given up: the next content replaces what is still typed in the page. */
 const clean=()=>{state.dirty=false;resend=true;post({type:'clean'});};
 function loading(){shown={type:'loading',nav:navOf(),text:'Reading local engine…'};post(shown);}
 async function refresh(force=false){
  if(!mainPanel||!mainPanel.visible)return;
  if((state.dirty&&!force)||busy&&!force||rendering){if(force&&rendering)renderAgain=true;return;}
  rendering=true;const token=++generation,view=state.view;
  try{
   const runtime=await client.call('runtime status');
   state.runtime=runtime;emitter.fire();
   if(runtime.state==='UNREACHABLE')throw Error(runtime.reason||'Runtime unreachable');
   const module=load(view);
   const body=module?await module.render(ctx):'<h1>'+esc(view)+'</h1><p>This view is not available in this build.</p>';
   if(token!==generation||state.view!==view||state.dirty)return;
   state.navStale=false;lastRefresh='Refreshed '+new Date().toLocaleTimeString();
   show(body,!force);remember();emitter.fire();
   if(message?.refresh)notify('');
  }catch(e){
   if(token!==generation||state.view!==view)return;
   state.navStale=true;emitter.fire();
   const stale=(lastRefresh?'Stale — last successful '+lastRefresh.toLowerCase():'Unavailable');
   notify(String(e.message||e),true);message.refresh=true;
   if(shown?.type==='loading')shown.text='This view could not be read. It is tried again automatically.',post(shown);
   else if(shown)shown.text=stale;
   post({type:'refresh',text:stale});
  }finally{rendering=false;if(renderAgain){renderAgain=false;void refresh(true);}}
 }
 async function confirmDiscard(){
  if(!state.dirty)return true;
  const answer=await vscode.window.showWarningMessage('Discard unsaved changes?',{modal:true},'Discard changes');
  if(answer!=='Discard changes')return false;
  clean();return true;
 }
 async function navigate(view,fields={}){
  if(![...navigation.map(x=>x[0]),'task'].includes(view))return;
  if(!await confirmDiscard())return;
  state.view=view;Object.assign(state,fields);notify('');state.navStale=true;emitter.fire();
  ++generation;
  // Another filter or attempt within the page on screen only changes what differs.
  if(shown?.view!==pageKey(state)){lastRefresh='';loading();}
  await refresh(true);
 }
 async function importPlan(){
  const [uri]=await vscode.window.showOpenDialog({canSelectMany:false,filters:{'Task Plan':['md','json','markdown','txt']}})||[];
  if(!uri)return false;
  const bytes=await vscode.workspace.fs.readFile(uri);
  if(bytes.byteLength>1024*1024)throw Error('Task plan input exceeds the engine command limit (1 MiB). Use a smaller relevant plan source.');
  const source=Buffer.from(bytes).toString('utf8');
  const filename=basename(uri.fsPath);
  let input={title:filename,sourceRef:uri.toString(),source};
  if(filename.toLowerCase().endsWith('.json')){
   const value=JSON.parse(source);
   if(Array.isArray(value))input.tasks=value;
   else input={...value,sourceRef:uri.toString(),source};
   input.title=input.title||filename;
  }
  if(Buffer.byteLength(JSON.stringify({command:'plan.import',input}),'utf8')>1024*1024)throw Error('Task plan and its structured definitions exceed the engine command limit (1 MiB). Import a smaller plan source.');
  const result=await ctx.command('plan.import',input);
  state.planId=result.workflow.id;return true;
 }
 async function handle(msg){
  if(msg.action==='ready'){
   ready=true;post({type:'memory',memory});if(shown)post(shown);post({type:'busy',busy});if(message)post({type:'notice',...message});return;
  }
  if(msg.action==='remember'){(memory[msg.view]??={})[msg.key]=msg.open;while(Object.keys(memory).length>100)delete memory[Object.keys(memory)[0]];remember();return;}
  if(msg.action==='dirty'){state.dirty=true;emitter.fire();post({type:'refresh',text:'Unsaved changes — refresh deferred'});return;}
  if(msg.action==='navigate'){
   const {action,view,...fields}=msg;
   if(busy){queued={view,fields};notify('Another command is still running. The selected view opens when it finishes.');}
   else await navigate(view,fields);
   return;
  }
  if(busy){notify('Another command is still running, so this action was not applied. Try again when it finishes.',true);return;}
  if(msg.action==='refresh'){if(await confirmDiscard())await refresh(true);return;}
  if(msg.action==='discard'){if(await confirmDiscard())await refresh(true);return;}
  if(state.dirty&&msg.values===undefined&&!await confirmDiscard())return;
  setBusy(true);
  try{
   let handled=false;
   if(msg.action==='command'){
    if(state.dirty&&!await confirmDiscard())return;
    await ctx.command(msg.command,msg.input);handled=true;
   }else if(msg.action==='runtime'){
    if(msg.command==='runtime stop'&&await vscode.window.showWarningMessage('Stop runtime and settle active work?',{modal:true},'Stop')!=='Stop')return;
    await ctx.command(msg.command);handled=true;
   }else if(msg.action==='importPlan')handled=await importPlan();
   else handled=await load(state.view)?.handle?.(ctx,msg);
   if(handled){
    clean();notify(['command','runtime','importPlan'].includes(msg.action)?'Command returned successfully. Reading engine state…':'');message.refresh=true;
    await refresh(true);
   }
  }catch(e){notify(String(e.message||e),true);}
  finally{
   setBusy(false);
   const next=queued;queued=undefined;
   if(next)await navigate(next.view,next.fields);
  }
 }
 function open(view='overview'){
  if(mainPanel){mainPanel.reveal();void handle({action:'navigate',view});return;}
  state.view=view;state.dirty=false;lastRefresh='';message=undefined;ready=false;
  mainPanel=vscode.window.createWebviewPanel('factory.main','Factory',vscode.ViewColumn.One,{enableScripts:true,retainContextWhenHidden:true});
  mainPanel.onDidDispose(()=>{mainPanel=undefined;ready=false;queued=undefined;clearInterval(timer);timer=undefined;},null,context.subscriptions);
  mainPanel.webview.onDidReceiveMessage(msg=>void handle(msg),null,context.subscriptions);
  mainPanel.onDidChangeViewState(e=>{if(e.webviewPanel.visible)void refresh();},null,context.subscriptions);
  mainPanel.webview.html=document(randomBytes(16).toString('hex'));loading();
  timer=setInterval(()=>void refresh(),config().refreshSeconds*1000);
  void refresh(true);
 }
 context.subscriptions.push(vscode.commands.registerCommand('factory.open',open),vscode.commands.registerCommand('factory.refresh',()=>mainPanel?void handle({action:'refresh'}):open()));
}
function deactivate(){if(timer)clearInterval(timer);timer=undefined;}
module.exports={activate,deactivate};
