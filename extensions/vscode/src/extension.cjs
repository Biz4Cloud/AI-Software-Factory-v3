const vscode=require('vscode');
const {randomBytes}=require('node:crypto');
const {readFileSync}=require('node:fs');
const {basename,join}=require('node:path');
const core=require('./core.cjs');
const {act,mono}=require('./ui/parts.cjs');
const navigation=require('./views/navigation.cjs');
const {Client,esc}=core;
const views=['overview','plan','task','requests','decisions','agents','reports','settings'];
let stopTimer;
const load=view=>require('./views/'+view+'.cjs');
const css=readFileSync(join(__dirname,'ui','theme.css'),'utf8'),script=readFileSync(join(__dirname,'ui','page.js'),'utf8');
function document(kind,body){
 const nonce=randomBytes(16).toString('hex');
 return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'nonce-'+nonce+'\'; script-src \'nonce-'+nonce+'\'"><style nonce="'+nonce+'">'+css+'</style></head><body class="'+kind+'">'+body+'<script nonce="'+nonce+'">'+script+'</script></body></html>';
}
const panelBody='<div class="refresh"><span id="refresh">Not refreshed</span><span id="busy" role="status"></span>'+core.button('Refresh',{action:'refresh'},{secondary:true})+'</div><div id="notice" role="status"></div><main><p class="muted">Reading local engine…</p></main>';
const sideBody='<div id="notice" role="status"></div><main></main>';
/** Identifies what a page shows: expanded sections and the scroll position are remembered for each. */
const pageKey=s=>[s.view,...({task:[s.taskId,s.taskTabs?.[s.taskId]],plan:[s.planId],requests:[s.requestId],settings:[s.settingsTab||'Project',s.settingsTab==='Agent profiles'?s.profileId:undefined]})[s.view]||[]].filter(Boolean).join(':');
const kept=['settingsTab','agentFilter'];
/** One webview; nothing is sent before its script listens, and what it must show is sent again when it starts again. */
const surface=()=>({webview:undefined,ready:false,post(message){if(this.ready)void this.webview.postMessage(message);}});

function activate(context){
 const config=()=>{const c=vscode.workspace.getConfiguration('factory');return {cliPath:c.get('cliPath'),nodePath:c.get('nodePath'),dataHome:c.get('dataHome'),refreshSeconds:c.get('refreshSeconds',8)};};
 const client=new Client(config);
 const saved=context.workspaceState.get('factory.ui',{});
 const state={view:'overview',dirty:false,taskTabs:{},...saved.selected},memory=saved.sections||{};
 const remember=()=>void context.workspaceState.update('factory.ui',{selected:Object.fromEntries(kept.map(k=>[k,state[k]])),sections:memory});
 const main=surface(),side=surface();
 let panel,sideView,timer,busy=false,rendering=false,generation=0,lastRefresh='',message,renderAgain=false,queued,shown,resend=false,sideShown;
 const notify=(text,error=false)=>{message={text,error};main.post({type:'notice',text,error});if(!text||!panel?.visible)side.post({type:'notice',text,error});};
 const ctx={vscode,client,command:(cmd,input)=>client.call(cmd,input),state,html:core,get view(){return state.view;},refresh:()=>refresh(true),navigate:(view,fields={})=>navigate(view,fields)};
 const setBusy=value=>{busy=value;main.post({type:'busy',busy});showSide();};
 /** The page changes only what differs. The last content is kept for a page that starts (again) later. */
 function show(body,auto){
  const view=pageKey(state);
  if(auto&&!resend&&shown?.view===view&&shown.body===body){shown.text=lastRefresh;main.post({type:'refresh',text:lastRefresh});return;}
  shown={type:'body',view,body,text:lastRefresh};resend=false;main.post({...shown,auto});
 }
 function showSide(){
  const o=state.overview,origin=o?.workflow?.type==='REQUEST'&&o.tasks.some(t=>t.id===state.taskId)?'requests':'plan';
  const body=navigation.render({...state,view:panel?state.view==='task'?origin:state.view:undefined,busy});
  if(body===sideShown?.body)return;
  sideShown={type:'body',view:'navigation',body};side.post(sideShown);
 }
 /** Edits were saved or given up: the next content replaces what is still typed in the page. */
 const clean=()=>{state.dirty=false;resend=true;main.post({type:'clean'});};
 function loading(){shown={type:'loading',text:'Reading local engine…'};main.post(shown);}
 /** Reads what the menu and the overview need in one command; the menu follows even when the page cannot be read. */
 async function read(){
  state.dataHome=config().dataHome;
  try{
   try{
    const overview=await client.call('overview.get');
    Object.assign(state,{runtime:overview.runtime,overview,projectName:overview.project.name,problem:undefined,readAt:new Date().toLocaleTimeString()});
   }catch(e){
    const runtime=await client.call('runtime status');
    if(runtime.state==='RUNNING')throw e.message==='overview.get'?Error('This extension needs a newer Factory engine. Update the factory command, then restart the runtime.'):e;
    Object.assign(state,{runtime,problem:undefined});
    if(runtime.state!=='UNREACHABLE')state.overview=undefined;
   }
  }catch(e){state.problem=String(e.message||e);throw e;}
  finally{showSide();}
 }
 async function refreshSide(){
  if(rendering)return;
  rendering=true;
  try{await read();if(message?.refresh)notify('');}catch{/* the menu shows the problem */}
  finally{rendering=false;if(renderAgain){renderAgain=false;void refresh(true);}}
 }
 const stopped=()=>{const s=state.runtime.state;return '<div class="empty"><h1>'+(s==='STOPPED'?'The runtime is stopped':s==='UNREACHABLE'?'The runtime does not answer':'The runtime is not ready yet')+'</h1><p>'+esc(state.runtime.reason||'This page can be read while the runtime runs.')+'</p>'+(state.runtime.dataHome?'<p class="muted">Data home: '+mono(state.runtime.dataHome)+'</p>':'')+navigation.defaultHome(state.runtime,state.dataHome)+(navigation.startable(s)?'<p>'+act('Start runtime',{action:'runtime',command:'runtime start'},{kind:'primary',icon:'play'})+'</p>':'')+'</div>';};
 async function refresh(force=false){
  if(!panel?.visible){if(force)await refreshSide();return;}
  if((state.dirty&&!force)||busy&&!force||rendering){if(force&&rendering)renderAgain=true;return;}
  rendering=true;const token=++generation,view=state.view;
  try{
   await read();
   const s=state.runtime.state,known=shown?.type==='body'&&!shown.placeholder;
   // Data that was read before stays on the page, marked as old.
   if(s!=='RUNNING'&&(view!=='overview'||s==='UNREACHABLE')&&known)throw Error(state.runtime.reason||(s==='STOPPED'?'The runtime is stopped.':'The runtime is not ready.'));
   const placeholder=s!=='RUNNING';
   const body=placeholder&&view!=='overview'?stopped():await load(view).render(ctx);
   if(token!==generation||state.view!==view||state.dirty)return;
   lastRefresh='Refreshed '+new Date().toLocaleTimeString();
   show(body,!force);shown.placeholder=placeholder;remember();
   if(message?.refresh)notify('');
  }catch(e){
   if(token!==generation||state.view!==view)return;
   const stale=lastRefresh?lastRefresh.replace('Refreshed','Stale — last read at'):'Unavailable';
   notify(String(e.message||e),true);message.refresh=true;
   if(shown?.type==='loading')shown.text='This view could not be read. It is tried again automatically.',main.post(shown);
   else if(shown)shown.text=stale;
   main.post({type:'refresh',text:stale});
  }finally{rendering=false;if(renderAgain){renderAgain=false;void refresh(true);}}
 }
 /** `keep`: the edits are given up only when the command that follows has succeeded. */
 async function confirmDiscard(text='Discard unsaved changes?',keep=false){
  if(!state.dirty)return true;
  if(await vscode.window.showWarningMessage(text,{modal:true},'Discard changes')!=='Discard changes')return false;
  if(!keep)clean();return true;
 }
 async function navigate(view,fields={}){
  if(!views.includes(view))return;
  if(!await confirmDiscard()){resend=true;return;}
  state.view=view;Object.assign(state,fields);notify('');showSide();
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
 const restart=target=>{target.ready=true;if(target===main){main.post({type:'memory',memory});if(shown)main.post(shown);main.post({type:'busy',busy});}else{showSide();side.post(sideShown);}if(message)target.post({type:'notice',...message});};
 async function handle(msg){
  if(msg.action==='remember'){(memory[msg.view]??={})[msg.key]=msg.open;while(Object.keys(memory).length>100)delete memory[Object.keys(memory)[0]];remember();return;}
  if(msg.action==='dirty'){state.dirty=true;main.post({type:'refresh',text:'Unsaved changes — refresh deferred'});return;}
  if(msg.action==='navigate'){
   const {action,view,...fields}=msg;
   if(busy){queued={view,fields};notify('Another command is still running. The selected view opens when it finishes.');}
   else await navigate(view,fields);
   return;
  }
  if(msg.action==='dataHomeSetting'){await vscode.commands.executeCommand('workbench.action.openSettings','factory.dataHome');return;}
  if(busy){notify('Another command is still running, so this action was not applied. Try again when it finishes.',true);return;}
  if(msg.action==='refresh'||msg.action==='discard'){if(await confirmDiscard())await refresh(true);return;}
  if(state.dirty&&(msg.values===undefined||msg.others)&&!await confirmDiscard(msg.others?'Other changes on this page are not saved and would be lost.':undefined,true))return;
  setBusy(true);
  try{
   let handled=false;
   if(msg.action==='command'){await ctx.command(msg.command,msg.input);handled=true;}
   else if(msg.action==='runtime'){
    if(msg.command==='runtime stop'&&await vscode.window.showWarningMessage('Stop runtime and settle active work?',{modal:true},'Stop')!=='Stop')return;
    await ctx.command(msg.command);handled=true;
   }else if(msg.action==='importPlan')handled=await importPlan();
   else handled=await load(state.view).handle?.(ctx,msg);
   if(handled){
    clean();notify(['command','runtime','importPlan'].includes(msg.action)?'Done. Reading the new state…':'');message.refresh=true;
    await refresh(true);
   }
  }catch(e){notify(String(e.message||e),true);}
  finally{
   setBusy(false);
   const next=queued;queued=undefined;
   if(next)await navigate(next.view,next.fields);
  }
 }
 function tick(){if(panel?.visible&&!state.dirty&&!busy)void refresh();else if(sideView?.visible||panel?.visible)void refreshSide();}
 function startTimer(){if(timer)return;timer=setInterval(tick,config().refreshSeconds*1000);stopTimer=()=>{clearInterval(timer);timer=undefined;};}
 function open(view,fields={}){
  if(panel){panel.reveal();if(view)void handle({action:'navigate',view,...fields});return;}
  state.view=view||'overview';Object.assign(state,fields);state.dirty=false;lastRefresh='';message=undefined;main.ready=false;
  panel=vscode.window.createWebviewPanel('factory.main','Factory',vscode.ViewColumn.One,{enableScripts:true,retainContextWhenHidden:true});
  main.webview=panel.webview;
  panel.onDidDispose(()=>{panel=undefined;main.ready=false;queued=undefined;state.dirty=false;showSide();},null,context.subscriptions);
  panel.webview.onDidReceiveMessage(msg=>msg.action==='ready'?restart(main):void handle(msg),null,context.subscriptions);
  panel.onDidChangeViewState(e=>{if(e.webviewPanel.visible)void refresh();},null,context.subscriptions);
  panel.webview.html=document('panel',panelBody);loading();showSide();startTimer();
  void refresh(true);
 }
 context.subscriptions.push(vscode.window.registerWebviewViewProvider('factory.navigation',{resolveWebviewView(view){
  sideView=view;side.webview=view.webview;side.ready=false;view.webview.options={enableScripts:true};
  view.webview.onDidReceiveMessage(msg=>{
   if(msg.action==='ready')restart(side);
   else if(msg.action==='navigate'){const {action,view:target,...fields}=msg;open(target,fields);}
   else void handle(msg);
  },null,context.subscriptions);
  view.onDidChangeVisibility(()=>{if(view.visible)tick();},null,context.subscriptions);
  view.onDidDispose(()=>{sideView=undefined;side.ready=false;},null,context.subscriptions);
  view.webview.html=document('side',sideBody);startTimer();tick();
 }}),vscode.commands.registerCommand('factory.open',open),vscode.commands.registerCommand('factory.refresh',()=>panel?void handle({action:'refresh'}):open()));
}
function deactivate(){stopTimer?.();}
module.exports={activate,deactivate};
