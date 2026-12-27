const {test}=require('node:test');
const assert=require('node:assert/strict');
const Module=require('node:module');
const {Client,details,tag,tabs,steps,section}=require('../src/core.cjs');
const navigation=require('../src/views/navigation.cjs');
const overview=require('../src/views/overview.cjs');
const agents=require('../src/views/agents.cjs');
const settle=async()=>{for(let i=0;i<4;i++)await new Promise(r=>setImmediate(r));};

const sample=(o={})=>({runtime:{state:'RUNNING',version:'1',dataHome:'H'},readiness:{claude:null,worker:null},project:{id:'p',name:'Demo <1>'},slots:{used:1,capacity:3},hostSessions:0,
 workflow:{id:'w',type:'PLAN',title:'Plan',status:'ACTIVE',startedAt:'2026-01-01T00:00:00Z',progress:{completed:1,total:3}},phases:[],
 tasks:[['a','COMPLETED','TERMINAL',[],true],['b','PENDING','WAITING',[{code:'DEPENDENCY',detail:'c'}],true],['c','IN_PROGRESS','BLOCKED',[{code:'OWNER_DECISION',detail:'d1'}],true],['d','PENDING','BLOCKED',[{code:'APPROVAL_REQUIRED'}],false]].map(([id,status,state,reasons,approved])=>({id,title:'Task '+id,status,state,reasons,approved,commits:id==='a'?[{repoId:'r',commit:'abcdef123456'}]:[]})),
 decisions:[{id:'d1',taskId:'c',taskTitle:'Task c',question:'Which way?',createdAt:'2026-01-01T00:00:00Z'}],
 running:[{attemptId:'x',kind:'verification',taskId:'b',taskTitle:'Task b',profileName:'Code Review',model:'m',startedAt:'2026-01-01T00:00:00Z',lastMessage:'Reading'}],...o});
/** Starts the extension against a stand-in for VS Code; `stored` survives between two starts like workspace state. */
function start(t,stored={}){
 const h={posted:[],menu:[],pages:[],commands:{},body:details('Diagnostics','x'),fail:false,stored,calls:[],runtime:{state:'RUNNING'}};
 const webview={postMessage:async m=>{h.posted.push(m);},onDidReceiveMessage:f=>{h.receive=f;},set html(v){h.pages.push(v);}};
 const panel={visible:true,webview,reveal(){},onDidDispose(){},onDidChangeViewState(){}};
 const vscode={ViewColumn:{One:1},workspace:{getConfiguration:()=>({get:(k,d)=>h.settings?.[k]??d})},
  window:{registerWebviewViewProvider:(id,p)=>{h.provider=p;return {};},createWebviewPanel:()=>panel,showWarningMessage:async(text,options,answer)=>answer},commands:{registerCommand:(id,f)=>{h.commands[id]=f;return {};},executeCommand:async(...a)=>{h.executed=a;}}};
 const load=Module._load;Module._load=function(id,...rest){return id==='vscode'?vscode:load.call(this,id,...rest);};
 t.after(()=>{Module._load=load;});
 t.mock.method(globalThis,'setInterval',f=>{h.timer=f;return undefined;});
 for(const view of [overview,agents])t.mock.method(view,'render',async()=>h.body);
 t.mock.method(Client.prototype,'call',async cmd=>{h.calls.push(cmd);if(h.fail)throw Error('engine gone');if(cmd==='slow')await new Promise(r=>{h.release=r;});if(cmd==='runtime status')return h.runtime;if(cmd!=='overview.get')return [];if(h.old)throw Error('overview.get');if(h.runtime.state!=='RUNNING')throw Error('Runtime is stopped');return {...sample(),runtime:h.runtime};});
 delete require.cache[require.resolve('../src/extension.cjs')];
 require('../src/extension.cjs').activate({subscriptions:[],workspaceState:{get:(k,d)=>structuredClone(stored[k]??d),update:async(k,v)=>{stored[k]=structuredClone(v);}}});
 /** Shows the left menu. */
 h.showMenu=()=>{const view={visible:true,webview:{options:{},postMessage:async m=>{h.menu.push(m);},onDidReceiveMessage:f=>{h.menuClick=f;},set html(v){}},onDidChangeVisibility(){},onDidDispose(){}};h.provider.resolveWebviewView(view);h.menuClick({action:'ready'});};
 h.last=type=>h.posted.findLast(m=>m.type===type);
 return h;
}

test('the page is written once; views, refreshes and clicks during a command only send content',async t=>{
 const h=start(t);
 h.commands['factory.open']();await settle();
 assert.equal(h.posted.length,0,'nothing is sent before the page listens');
 h.receive({action:'ready'});
 assert.equal(h.last('body').view,'overview');assert.match(h.last('body').body,/data-key="Diagnostics"/);
 h.posted.length=0;
 h.timer();await settle();
 assert.deepEqual(h.posted.map(m=>m.type),['refresh'],'unchanged content is not sent again');
 h.body='<p>new</p>';h.timer();await settle();
 assert.equal(h.last('body').auto,true);assert.equal(h.last('body').body,'<p>new</p>');

 h.receive({action:'command',command:'slow'});
 assert.deepEqual(h.posted.at(-1),{type:'busy',busy:true});
 h.receive({action:'command',command:'second'});
 assert.match(h.posted.at(-1).text,/not applied/);assert.equal(h.posted.at(-1).error,true);
 h.receive({action:'navigate',view:'decisions'});
 assert.match(h.posted.at(-1).text,/opens when it finishes/);
 h.release();await settle();await settle();
 assert.equal(h.last('busy').busy,false);
 assert.equal(h.last('body').view,'decisions','the queued view opens');
 assert.equal(h.pages.length,1);
});

test('a failed refresh keeps the content, says it is stale, and the message goes away on recovery',async t=>{
 const h=start(t);
 h.commands['factory.open']();h.receive({action:'ready'});await settle();
 h.posted.length=0;h.fail=true;h.timer();await settle();
 assert.equal(h.last('body'),undefined);assert.match(h.last('refresh').text,/^Stale/);assert.match(h.last('notice').text,/engine gone/);
 h.fail=false;h.timer();await settle();
 assert.equal(h.last('notice').text,'');assert.match(h.last('refresh').text,/^Refreshed/);
});

test('unsaved edits stop the refresh; giving them up restores unchanged content even after a failed read',async t=>{
 const h=start(t);
 h.commands['factory.open']();h.receive({action:'ready'});await settle();
 h.posted.length=0;h.receive({action:'dirty'});h.body='<p>other</p>';h.timer();await settle();
 assert.equal(h.last('body'),undefined);
 h.body=details('Diagnostics','x');h.fail=true;h.receive({action:'discard'});await settle();
 assert(h.last('clean'));
 h.fail=false;h.timer();await settle();
 assert.equal(h.last('body').body,h.body,'the page needs it to drop the typed text');
});

test('expanded sections and the chosen tab survive closing and starting again',async t=>{
 const stored={},h=start(t,stored);
 h.commands['factory.open']();h.receive({action:'ready'});await settle();
 h.receive({action:'remember',view:'overview',key:'k',open:true});
 h.receive({action:'navigate',view:'agents',agentFilter:'Failed'});await settle();
 t.mock.restoreAll();
 const again=start(t,stored);again.commands['factory.open']();again.receive({action:'ready'});await settle();
 assert.deepEqual(again.last('memory').memory,{overview:{k:true}});
 assert.equal(stored['factory.ui'].selected.agentFilter,'Failed');
});

test('states, tabs and steps say in words what they show in colour',()=>{
 assert.match(tag('IN_REVIEW'),/class="tag review".*<svg.*In review/);
 assert.match(tag('SOMETHING_NEW'),/Something new/);assert.match(tag('<b>'),/&lt;b&gt;/);
 assert.match(tabs('Settings',[['A',{action:'x'}],['B',{action:'y'}]],'B'),/aria-current="true">B</);
 assert.equal(steps(['One','Two','Three'],1).match(/aria-current="step"/g).length,1);
 assert.match(section('Runtime','x'),/data-key="Runtime"/);
});

test('the menu works without the page, opens it, and follows while an edit stops the page',async t=>{
 const h=start(t);h.showMenu();await settle();
 assert.match(h.menu.at(-1).body,/Demo &lt;1&gt;/);assert.match(h.menu.at(-1).body,/Which way\?/);
 assert.equal(h.pages.length,0);
 h.menuClick({action:'navigate',view:'agents',attemptId:'x'});await settle();
 assert.equal(h.pages.length,1);assert.match(h.menu.at(-1).body,/data-key="agents"[^>]* aria-current="page"/);
 h.receive({action:'ready'});h.receive({action:'dirty'});h.posted.length=0;
 h.runtime={state:'STOPPED'};h.timer();await settle();
 assert.match(h.menu.at(-1).body,/Start runtime/);assert.equal(h.last('body'),undefined);
});

test('a refresh of the overview costs one engine command; an engine without it is named as the cause',async t=>{
 const h=start(t);h.commands['factory.open']();h.receive({action:'ready'});await settle();
 h.calls.length=0;h.timer();await settle();
 assert.deepEqual(h.calls,['overview.get']);
 h.old=true;h.timer();await settle();
 assert.match(h.last('notice').text,/newer Factory engine/);
});

test('a page opened while the runtime is stopped offers to start it; later data replaces the hint',async t=>{
 const h=start(t);h.runtime={state:'STOPPED'};
 h.commands['factory.open']('agents');h.receive({action:'ready'});await settle();
 assert.match(h.last('body').body,/The runtime is stopped.*Start runtime/);
 h.runtime={state:'RUNNING'};h.timer();await settle();
 assert.equal(h.last('body').body,h.body);
 h.posted.length=0;h.runtime={state:'STOPPED'};h.timer();await settle();
 assert.equal(h.last('body'),undefined,'data that was read stays');assert.match(h.last('refresh').text,/^Stale/);
});

test('a stopped runtime names its data home; an empty setting is explained and can be opened',async t=>{
 const h=start(t);h.runtime={state:'STOPPED',dataHome:'C:\\Users\\me\\<default>'};h.showMenu();
 h.commands['factory.open']('agents');h.receive({action:'ready'});await settle();
 for(const body of [h.last('body').body,h.menu.at(-1).body])assert.match(body,/setting <strong>Data Home<\/strong> is empty.*Open the setting.*Start runtime/);
 assert.match(h.last('body').body,/me\\&lt;default&gt;/);
 h.receive({action:'dataHomeSetting'});await settle();assert.deepEqual(h.executed,['workbench.action.openSettings','factory.dataHome']);
 h.settings={dataHome:'D:\\home'};h.runtime={state:'STOPPED',dataHome:'D:\\home'};h.receive({action:'refresh'});await settle();
 assert.doesNotMatch(h.menu.at(-1).body,/is empty/);
});

test('overview: the production line shows approved work with its reason, commit and waiting question',async()=>{
 const {render}=require('../src/views/overview.cjs'),o=sample();
 const body=await render({state:{runtime:o.runtime,overview:o},command:async()=>{throw Error('one read is enough');}});
 assert.match(body,/Starts after Task c|Code Review, /);assert.match(body,/Commit abcdef1/);assert.match(body,/Waiting for your answer/);assert.match(body,/Which way\?/);
 assert.match(body,/1 task is not approved yet/);assert(!body.includes('Task d'),'unapproved work is not part of the line');
 assert.match(navigation.render({runtime:{state:'UNREACHABLE',reason:'No answer'},overview:o,readAt:'9:00',projectName:'Demo'}),/Not reachable.*last known state, read at 9:00/);
});

test('edits are given up only when the command that replaces them has succeeded',async t=>{
 const h=start(t);let fail=true;t.mock.method(agents,'handle',async()=>{if(fail)throw Error('refused');return true;});
 h.commands['factory.open']('agents');h.receive({action:'ready'});await settle();
 h.receive({action:'dirty'});h.posted.length=0;h.receive({action:'x',values:{a:1},others:true});await settle();
 assert.equal(h.last('clean'),undefined);assert.match(h.last('notice').text,/refused/);h.body='<p>new</p>';h.timer();await settle();assert.equal(h.last('body'),undefined);
 fail=false;h.receive({action:'x',values:{a:1},others:true});await settle();assert(h.last('clean'));assert.equal(h.last('body').body,h.body);
});
