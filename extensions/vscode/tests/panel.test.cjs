const {test}=require('node:test');
const assert=require('node:assert/strict');
const Module=require('node:module');
const {Client,details}=require('../src/core.cjs');
const overview=require('../src/views/overview.cjs');

test('refresh replaces only the content; clicks during a command are queued or reported',async t=>{
 const posted=[],pages=[];let receive,release,timer;
 class EventEmitter{event=()=>{};fire(){}}
 const webview={postMessage:async m=>{posted.push(m);},onDidReceiveMessage:f=>{receive=f;},set html(v){pages.push(v);}};
 const panel={visible:true,webview,reveal(){},onDidDispose(){},onDidChangeViewState(){}};
 const commands={};
 const vscode={EventEmitter,ViewColumn:{One:1},TreeItem:class{},ThemeIcon:class{},workspace:{getConfiguration:()=>({get:(k,d)=>d})},
  window:{registerTreeDataProvider:()=>({}),createWebviewPanel:()=>panel},commands:{registerCommand:(id,f)=>{commands[id]=f;return {};}}};
 const load=Module._load;Module._load=function(id,...rest){return id==='vscode'?vscode:load.call(this,id,...rest);};
 t.after(()=>{Module._load=load;});
 t.mock.method(globalThis,'setInterval',f=>{timer=f;return undefined;});
 t.mock.method(overview,'render',async()=>details('Diagnostics','x'));
 t.mock.method(Client.prototype,'call',async cmd=>{if(cmd==='slow')await new Promise(r=>{release=r;});return {state:'RUNNING'};});
 const settle=()=>new Promise(r=>setImmediate(r));
 require('../src/extension.cjs').activate({subscriptions:[]});
 commands['factory.open']();await settle();
 const id=/<body data-id="([a-f0-9]+)"/.exec(pages.at(-1))[1];
 receive({action:'ready',id});
 const loaded=pages.length;
 timer();await settle();
 assert.equal(pages.length,loaded,'automatic refresh must not reload the page');
 assert.equal(posted.at(-1).type,'body');assert.equal(posted.at(-1).auto,true);
 assert.match(posted.at(-1).body,/data-key="Diagnostics"/);

 receive({action:'command',command:'slow'});
 assert.deepEqual(posted.at(-1),{type:'busy',busy:true});
 receive({action:'command',command:'second'});
 assert.match(posted.at(-1).text,/not applied/);assert.equal(posted.at(-1).error,true);
 receive({action:'navigate',view:'overview'});
 assert.match(posted.at(-1).text,/opens when it finishes/);assert.equal(pages.length,loaded);
 release();await settle();await settle();
 assert(posted.some(m=>m.type==='busy'&&!m.busy));
 assert(pages.length>loaded,'the queued view opens');
});
