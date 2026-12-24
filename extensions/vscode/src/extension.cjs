const vscode=require('vscode');
const {randomBytes}=require('node:crypto');
const {basename}=require('node:path');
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
function document(body,nonce,view,refreshed,message){
 const nav=navigation.map(([id,label])=>core.button(label,{action:'navigate',view:id},{secondary:id!==view})).join('');
 return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'nonce-'+nonce+'\'; script-src \'nonce-'+nonce+'\'"><style nonce="'+nonce+'">'+css+'</style></head><body data-id="'+nonce+'"><nav>'+nav+'</nav><div class="refresh"><span id="refresh">'+esc(refreshed||'Not refreshed')+'</span><span id="busy" role="status"></span>'+core.button('Refresh',{action:'refresh'},{secondary:true})+'</div><div id="notice" role="status" class="'+(message?.error?'error':'')+'">'+esc(message?.text||'')+'</div><main>'+body+'</main><script nonce="'+nonce+'">'+script+'</script></body></html>';
}
const css=`
:root{color-scheme:light dark}*{box-sizing:border-box}body{font-family:var(--vscode-font-family);font-size:var(--vscode-font-size);color:var(--vscode-foreground);background:var(--vscode-editor-background);margin:0;padding:16px 20px}nav,.actions{display:flex;gap:8px;align-items:center;flex-wrap:wrap}nav{padding-bottom:14px;border-bottom:1px solid var(--vscode-panel-border)}h1{font-size:1.6em;margin:18px 0 10px}h2{font-size:1.15em;margin:0 0 12px}section{margin:14px 0;padding:14px;border:1px solid var(--vscode-panel-border);border-radius:4px}button{font:inherit;color:var(--vscode-button-foreground);background:var(--vscode-button-background);border:1px solid transparent;padding:6px 10px;border-radius:2px;cursor:pointer;text-align:left}button:hover{background:var(--vscode-button-hoverBackground)}button.secondary{color:var(--vscode-button-secondaryForeground);background:var(--vscode-button-secondaryBackground)}button.secondary:hover{background:var(--vscode-button-secondaryHoverBackground)}button:disabled{opacity:.5;cursor:not-allowed}main{transition:opacity .15s .3s}main[inert]{opacity:.55}button:focus-visible,input:focus-visible,textarea:focus-visible,select:focus-visible,summary:focus-visible{outline:1px solid var(--vscode-focusBorder);outline-offset:2px}.refresh{display:flex;align-items:center;justify-content:space-between;color:var(--vscode-descriptionForeground);margin-top:10px}.muted{color:var(--vscode-descriptionForeground)}.error,#notice.error{color:var(--vscode-errorForeground)}#notice:not(:empty){border:1px solid var(--vscode-panel-border);border-radius:3px;margin-top:8px;padding:8px}.metrics{display:flex;gap:10px;flex-wrap:wrap;margin:10px 0}.metric{flex:1;min-width:130px;padding:12px;border:1px solid var(--vscode-panel-border);display:flex;flex-direction:column;gap:5px}.metric strong{font-size:1.55em}.metric progress{width:100%;accent-color:var(--vscode-progressBar-background)}.tag{display:inline-block;padding:3px 6px;border:1px solid var(--vscode-panel-border);font-size:.9em;border-radius:3px}.table-wrap{overflow:auto}table{width:100%;border-collapse:collapse;text-align:left}td,th{vertical-align:top;padding:8px;border-bottom:1px solid var(--vscode-panel-border);overflow-wrap:anywhere}th{color:var(--vscode-descriptionForeground)}pre{background:var(--vscode-textCodeBlock-background);padding:8px;white-space:pre-wrap;overflow-wrap:anywhere;max-height:36vh;overflow:auto}label{display:block;margin:10px 0}label>span{display:block;color:var(--vscode-descriptionForeground);margin-bottom:4px}label.checkbox{display:flex;gap:8px;align-items:center}input:not([type=checkbox]),select,textarea{font:inherit;color:var(--vscode-input-foreground);background:var(--vscode-input-background);border:1px solid var(--vscode-input-border,var(--vscode-panel-border));padding:7px;width:100%;min-height:28px}textarea{min-height:70px;resize:vertical}details{margin:8px 0;padding:8px;border:1px solid var(--vscode-panel-border)}summary{cursor:pointer}fieldset{border:1px solid var(--vscode-panel-border);margin:10px 0;padding:10px}legend{color:var(--vscode-descriptionForeground)}.editor-row{display:flex;align-items:end;gap:8px;flex-wrap:wrap;border-bottom:1px solid var(--vscode-panel-border);margin-bottom:8px;padding-bottom:8px}.editor-row label{flex:1;min-width:160px;margin:0}.editor-row button{align-self:end}main{max-width:1300px}a{color:var(--vscode-textLink-foreground)}
`;
const script=`
const vscode=acquireVsCodeApi();
let dirty=false;
function tell(msg){if(msg.action==='dirty')dirty=true;vscode.postMessage(msg);}
function show(text,error){const n=document.getElementById('notice');n.textContent=text;n.className=error?'error':'';}
function sections(){
 const seen={};
 return Array.from(document.querySelectorAll('main details')).map(node=>{
  const path=[];for(let n=node;n;n=n.parentElement.closest('details'))path.unshift(n.dataset.key||'');
  const key=JSON.stringify(path);seen[key]=(seen[key]||0)+1;return {node,key:key+seen[key]};
 });
}
function update(body){
 const open=new Set(sections().filter(s=>s.node.open).map(s=>s.key)),x=scrollX,y=scrollY;
 document.querySelector('main').innerHTML=body;
 for(const s of sections())if(open.has(s.key))s.node.open=true;
 scrollTo(x,y);
}
document.addEventListener('click',e=>{
 const add=e.target.closest('button[data-row-add]'),remove=e.target.closest('button[data-row-remove]');
 if(add){const group=add.closest('[data-rows]');group.querySelector('[data-row-list]').append(group.querySelector('template').content.cloneNode(true));tell({action:'dirty'});return;}
 if(remove){remove.closest('[data-row]').remove();tell({action:'dirty'});return;}
 const b=e.target.closest('button[data-message]');if(b&&!b.disabled)tell(JSON.parse(b.dataset.message));
});
document.addEventListener('input',e=>{if(e.target.closest('form'))tell({action:'dirty'});});
document.addEventListener('change',e=>{if(e.target.closest('form'))tell({action:'dirty'});});
document.addEventListener('submit',e=>{
 const form=e.target.closest('form[data-message]');if(!form)return;e.preventDefault();
 try{
 const values={};
 for(const input of form.querySelectorAll('[name]')){
  if(input.disabled)continue;
  const name=input.name,kind=input.dataset.kind;
  if(input.type==='checkbox'){
   if(kind==='list'){if(!values[name])values[name]=[];if(input.checked)values[name].push(input.value);}
   else values[name]=input.checked;
  }else if(kind==='json'){values[name]=JSON.parse(input.value);}
  else if(kind==='lines'){values[name]=input.value.split(/\\r?\\n/).map(s=>s.trim()).filter(Boolean);}
  else values[name]=input.value;
 }
 for(const group of form.querySelectorAll('[data-rows]')){
  values[group.dataset.rows]=Array.from(group.querySelectorAll('[data-row-list] [data-row]')).map(row=>Object.fromEntries(Array.from(row.querySelectorAll('[data-member]')).map(input=>[input.dataset.member,input.value])));
 }
 tell({...JSON.parse(form.dataset.message),values});
 }catch(error){show('Invalid field: '+error.message,true);}
});
window.addEventListener('message',e=>{
 if(e.data.type==='notice')show(e.data.text,e.data.error);
 if(e.data.type==='refresh')document.getElementById('refresh').textContent=e.data.text;
 if(e.data.type==='busy'){document.querySelector('main').inert=e.data.busy;document.getElementById('busy').textContent=e.data.busy?'Working…':'';}
 // An edit made while an automatic refresh was being read must not be overwritten.
 if(e.data.type==='body'&&!(e.data.auto&&dirty)){dirty=false;update(e.data.body);document.getElementById('refresh').textContent=e.data.text;}
});
tell({action:'ready',id:document.body.dataset.id});
`;
function activate(context){
 const config=()=>{const c=vscode.workspace.getConfiguration('factory');return {cliPath:c.get('cliPath'),nodePath:c.get('nodePath'),dataHome:c.get('dataHome'),refreshSeconds:c.get('refreshSeconds',8)};};
 const client=new Client(config);
 const state={view:'overview',dirty:false};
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
 let busy=false,rendering=false,generation=0,lastRefresh='',message,renderAgain=false,queued,page={};
 const notify=(text,error=false)=>{message={text,error};if(mainPanel)void mainPanel.webview.postMessage({type:'notice',text,error});};
 const ctx={
  vscode,client,command:(cmd,input)=>client.call(cmd,input),state,html:core,
  get view(){return state.view;},
  refresh:()=>refresh(true),
  navigate:(view,fields={})=>navigate(view,fields)
 };
 const setBusy=value=>{busy=value;void mainPanel?.webview.postMessage({type:'busy',busy});};
 function write(body){
  if(!mainPanel)return;
  page={id:randomBytes(16).toString('hex'),view:state.view,ready:false};
  mainPanel.webview.html=document(body,page.id,state.view,lastRefresh,message);
 }
 /** Replacing only the content keeps expanded sections, scroll position and clicks made during a refresh. */
 function show(body,auto){
  if(page.ready&&page.view===state.view)void mainPanel?.webview.postMessage({type:'body',body,auto,text:lastRefresh});
  else write(body);
 }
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
   show(body,!force);emitter.fire();
  }catch(e){
   if(token!==generation||state.view!==view)return;
   state.navStale=true;emitter.fire();
   const stale=(lastRefresh?'Stale — last successful '+lastRefresh.toLowerCase():'Unavailable');
   if(mainPanel){void mainPanel.webview.postMessage({type:'refresh',text:stale});notify(String(e.message||e),true);}
  }finally{rendering=false;if(renderAgain){renderAgain=false;void refresh(true);}}
 }
 async function confirmDiscard(){
  if(!state.dirty)return true;
  const answer=await vscode.window.showWarningMessage('Discard unsaved changes?',{modal:true},'Discard changes');
  if(answer!=='Discard changes')return false;
  state.dirty=false;return true;
 }
 async function navigate(view,fields={}){
  if(![...navigation.map(x=>x[0]),'task'].includes(view))return;
  if(!await confirmDiscard())return;
  state.view=view;Object.assign(state,fields);message=undefined;lastRefresh='';state.navStale=true;emitter.fire();
  ++generation;write('<p>Loading '+esc(view)+'…</p>');await refresh(true);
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
  if(msg.action==='ready'){if(msg.id===page.id){page.ready=true;void mainPanel?.webview.postMessage({type:'busy',busy});}return;}
  if(msg.action==='dirty'){state.dirty=true;emitter.fire();void mainPanel?.webview.postMessage({type:'refresh',text:'Unsaved changes — refresh deferred'});return;}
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
   if(handled){state.dirty=false;notify(['command','runtime','importPlan'].includes(msg.action)?'Command returned successfully. Reading engine state…':'');await refresh(true);}
  }catch(e){notify(String(e.message||e),true);}
  finally{
   setBusy(false);
   const next=queued;queued=undefined;
   if(next)await navigate(next.view,next.fields);
  }
 }
 function open(view='overview'){
  if(mainPanel){mainPanel.reveal();void handle({action:'navigate',view});return;}
  state.view=view;state.dirty=false;lastRefresh='';message=undefined;
  mainPanel=vscode.window.createWebviewPanel('factory.main','Factory',vscode.ViewColumn.One,{enableScripts:true,retainContextWhenHidden:true});
  mainPanel.onDidDispose(()=>{mainPanel=undefined;queued=undefined;clearInterval(timer);timer=undefined;},null,context.subscriptions);
  mainPanel.webview.onDidReceiveMessage(msg=>void handle(msg),null,context.subscriptions);
  mainPanel.onDidChangeViewState(e=>{if(e.webviewPanel.visible)void refresh();},null,context.subscriptions);
  write('<p>Reading local engine…</p>');
  timer=setInterval(()=>void refresh(),config().refreshSeconds*1000);
  void refresh(true);
 }
 context.subscriptions.push(vscode.commands.registerCommand('factory.open',open),vscode.commands.registerCommand('factory.refresh',()=>mainPanel?void handle({action:'refresh'}):open()));
}
function deactivate(){if(timer)clearInterval(timer);timer=undefined;}
module.exports={activate,deactivate};
