const {test}=require('node:test');
const assert=require('node:assert/strict');
const Module=require('node:module');
const {Client,details,tag,tabs,steps,section}=require('../src/core.cjs');
const overview=require('../src/views/overview.cjs');
const agents=require('../src/views/agents.cjs');
const settle=async()=>{for(let i=0;i<4;i++)await new Promise(r=>setImmediate(r));};

/** Starts the extension against a stand-in for VS Code; `stored` survives between two starts like workspace state. */
function start(t,stored={}){
 const h={posted:[],pages:[],commands:{},body:details('Diagnostics','x'),fail:false,stored};
 class EventEmitter{event=()=>{};fire(){}}
 const webview={postMessage:async m=>{h.posted.push(m);},onDidReceiveMessage:f=>{h.receive=f;},set html(v){h.pages.push(v);}};
 const panel={visible:true,webview,reveal(){},onDidDispose(){},onDidChangeViewState(){}};
 const vscode={EventEmitter,ViewColumn:{One:1},TreeItem:class{},ThemeIcon:class{},workspace:{getConfiguration:()=>({get:(k,d)=>d})},
  window:{registerTreeDataProvider:()=>({}),createWebviewPanel:()=>panel,showWarningMessage:async(text,options,answer)=>answer},commands:{registerCommand:(id,f)=>{h.commands[id]=f;return {};}}};
 const load=Module._load;Module._load=function(id,...rest){return id==='vscode'?vscode:load.call(this,id,...rest);};
 t.after(()=>{Module._load=load;});
 t.mock.method(globalThis,'setInterval',f=>{h.timer=f;return undefined;});
 for(const view of [overview,agents])t.mock.method(view,'render',async()=>h.body);
 t.mock.method(Client.prototype,'call',async cmd=>{if(h.fail)throw Error('engine gone');if(cmd==='slow')await new Promise(r=>{h.release=r;});return cmd==='runtime status'?{state:'RUNNING'}:[];});
 delete require.cache[require.resolve('../src/extension.cjs')];
 require('../src/extension.cjs').activate({subscriptions:[],workspaceState:{get:(k,d)=>structuredClone(stored[k]??d),update:async(k,v)=>{stored[k]=structuredClone(v);}}});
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
 assert.equal(h.last('body').view,'decisions','the queued view opens');assert.equal(h.last('loading').nav,'decisions');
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
