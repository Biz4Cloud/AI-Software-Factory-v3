// Takes every screenshot of the installation guide by walking through its steps in a separate VS Code window.
//
//   npm install --no-save playwright-core
//   node scripts/guide-screenshots.mjs
//
// Before it runs, do steps 1 to 5 of the guide on Windows: factory on PATH, the VSIX built, the worker image built
// and the token saved with scripts/start-factory.ps1. It really runs one small job, so it uses your Claude plan.
// It creates home, hello-app and guide-vscode under C:\Factory and refuses to start when home or hello-app exists.
// Your own VS Code settings are not used. Everything visible in the images comes from C:\Factory.
import {execFileSync,spawn} from 'node:child_process';
import {existsSync,mkdirSync,rmSync,writeFileSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright-core';

const source=join(dirname(fileURLToPath(import.meta.url)),'..'),root=process.env.GUIDE_ROOT||'C:\\Factory';
const out=process.env.GUIDE_OUT||join(source,'docs','images','install'),image=process.env.GUIDE_IMAGE||'factory-worker:0.3.0';
const editor=process.env.GUIDE_VSCODE||join(process.env.LOCALAPPDATA,'Programs','Microsoft VS Code');
const home=join(root,'home'),app=join(root,'hello-app'),profile=join(root,'guide-vscode'),port=9344;
const wait=ms=>new Promise(r=>setTimeout(r,ms));
const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>!/^(ELECTRON|VSCODE)_|^CLAUDE/.test(k)));
const start=[ '-NoProfile','-ExecutionPolicy','Bypass','-File',join(source,'scripts','start-factory.ps1'),'-DataHome',home,...(process.env.GUIDE_TOKEN_FILE?['-TokenFile',process.env.GUIDE_TOKEN_FILE]:[])];
const factory=(...args)=>execFileSync('factory',[...args,'--data-home',home],{shell:true,encoding:'utf8',env});

function sample(){
 for(const d of ['src','tests'])mkdirSync(join(app,d),{recursive:true});
 writeFileSync(join(app,'package.json'),JSON.stringify({name:'hello-app',private:true,type:'module',scripts:{test:'node --test tests/*.test.mjs'}},null,2)+'\n');
 writeFileSync(join(app,'src','greeting.js'),'export function greet(name) {\n  return `Hello, ${name}!`;\n}\n');
 writeFileSync(join(app,'tests','greeting.test.mjs'),"import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { greet } from '../src/greeting.js';\n\ntest('greets by name', () => assert.equal(greet('Ada'), 'Hello, Ada!'));\n");
 const git=(...a)=>execFileSync('git',a,{cwd:app,stdio:'ignore'});
 git('init','-b','main');git('config','user.name','Developer');git('config','user.email','dev@example.com');git('add','.');git('commit','-m','First version');
}
const settings=(more={})=>writeFileSync(join(profile,'User','settings.json'),JSON.stringify({'factory.dataHome':home,'files.simpleDialog.enable':true,'window.dialogStyle':'custom','window.title':'${activeEditorShort}','window.commandCenter':false,
 'workbench.colorTheme':'Default Dark Modern','workbench.startupEditor':'none','workbench.editor.useModal':'off','workbench.secondarySideBar.defaultVisibility':'hidden','workbench.layoutControl.enabled':false,'workbench.statusBar.visible':false,'chat.disableAIFeatures':true,'telemetry.telemetryLevel':'off','update.mode':'none','extensions.autoCheckUpdates':false,...more},null,1));

if(existsSync(home)||existsSync(app)){console.error('Move or delete '+home+' and '+app+' first; this script starts from an empty installation.');process.exit(1);}
let code,browser,failed=async()=>{};
try{
 sample();rmSync(profile,{recursive:true,force:true});mkdirSync(join(profile,'User'),{recursive:true});settings();
 const own=['--user-data-dir',profile,'--extensions-dir',join(profile,'extensions')];
 execFileSync('"'+join(editor,'bin','code.cmd')+'"',[...own,'--install-extension',join(source,'extensions','vscode','ai-software-factory-0.3.0.vsix')],{shell:true,env,stdio:'inherit'});
 code=spawn(join(editor,'Code.exe'),[...own,'--remote-debugging-port='+port,'--disable-workspace-trust','--skip-welcome','--skip-release-notes','--new-window',app],{env,stdio:'ignore'});
 for(let i=0;i<60&&!browser;i++){await wait(1000);browser=await chromium.connectOverCDP('http://127.0.0.1:'+port).catch(()=>undefined);}
 let page;for(let i=0;i<60&&!page;i++){await wait(500);page=browser.contexts().flatMap(c=>c.pages()).find(p=>p.url().includes('workbench'));}
 page.setDefaultTimeout(15000);await wait(5000);
 const cdp=await page.context().newCDPSession(page);
 const size=(width,height)=>cdp.send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false}).then(()=>wait(900));
 const command=async text=>{await page.keyboard.press('F1');await wait(500);await page.keyboard.type(text);await wait(900);await page.keyboard.press('Enter');await wait(900);};
 const frame=async selector=>{for(let i=0;i<75;i++){for(const f of page.frames())if(f!==page.mainFrame()&&await f.locator(selector).count().catch(()=>0))return f;await wait(200);}throw Error('Not found: '+selector);};
 const settled=async()=>{for(let i=0;i<120;i++){const f=await frame('body.panel main');if(await f.evaluate(()=>/^Refreshed/.test(document.querySelector('#refresh').textContent)&&!document.querySelector('main').inert&&!document.querySelector('main').classList.contains('loading')))return f;await wait(200);}throw Error('The page did not settle');};
 const go=async id=>{await (await frame('body.side main')).locator('button.item[data-key='+id+']').click();await wait(400);return settled();};
 const press=async(f,name)=>{await f.getByRole('button',{name}).first().click();await wait(900);return settled();};
 const shot=async(name,height=800,target)=>{await page.mouse.move(2,2);await page.addStyleTag({content:'.window-title{visibility:hidden}'}).catch(()=>{});await wait(500);if(target)await target.evaluate(e=>e.scrollIntoView({block:'start'}));await wait(200);await page.screenshot({path:join(out,name+'.png'),clip:{x:0,y:0,width:1280,height}});console.log('image',name);};
 const reload=async()=>{await command('Developer: Reload Window');await wait(6000);await command('View: Show Factory');await frame('body.side main');};
 failed=()=>page.screenshot({path:join(root,'guide-failed.png')});
 mkdirSync(out,{recursive:true});await size(1280,800);

 // Step 6: the installed extension and its settings.
 await command('Extensions: Show Installed Extensions');await wait(1500);
 await page.locator('.extension-list-item').first().click();await wait(2500);await shot('extension-installed');
 await command('Preferences: Open Settings (UI)');await wait(1500);await page.keyboard.type('factory.');await wait(2000);await shot('extension-settings');
 await command('View: Close All Editors');

 // Troubleshooting: the command is not found.
 settings({'factory.cliPath':'factory-missing'});await command('View: Show Factory');await wait(1500);
 await frame('body.side main');await command('Factory: Open');await wait(4000);await shot('error-command',600);settings();await reload();

 // Step 7: stopped, then running.
 let f=await go('overview');await shot('overview-stopped',640);
 execFileSync('powershell',start,{stdio:'ignore',env}); // The runtime keeps an inherited pipe open, so its output is not read.
 f=await press(f,'Refresh');f=await go('overview');await f.getByRole('button',{name:'Check again'}).click();await wait(6000);f=await settled();await shot('overview-running',640);

 // Step 8: the repository.
 f=await go('settings');f=await press(f,'Open Project').catch(()=>f);
 await f.getByRole('button',{name:'Add a repository'}).click();await wait(1500);await page.keyboard.press('Control+A');await page.keyboard.type(app+'\\');await wait(1200);await page.keyboard.press('Enter');await wait(1800);
 f=await settled();await shot('repository-new',800,f.locator('[data-key="new repository"]'));
 await f.locator('form').getByRole('button',{name:'Add repository'}).click();await wait(1500);f=await settled();await shot('repository-ready',580);

 // Step 9: a wrong image name for the troubleshooting part, then the right one.
 const setImage=async name=>{f=await settled();await f.locator('.tabs button',{hasText:'Execution'}).click();await wait(900);f=await settled();await f.locator('input[name=workerImage]').fill(name);if(name===image)await shot('execution');
  await f.locator('form',{has:f.locator('input[name=workerImage]')}).locator('button[type=submit]').click();await wait(2000);f=await settled();};
 const check=async()=>{f=await go('overview');await f.getByRole('button',{name:'Check again'}).click();await wait(9000);f=await settled();};
 await setImage('factory-worker:missing');await check();await shot('error-image',660);
 f=await go('settings');await setImage(image);await check();await shot('overview-ready',640);

 // Step 11: the first job.
 f=await go('requests');await f.getByRole('button',{name:'New request'}).first().click({timeout:4000}).catch(()=>{});await wait(900);f=await settled();
 const form=f.locator('form',{has:f.getByRole('button',{name:'Create request'})});
 await form.locator('[name=title]').fill('Say goodbye');
 await form.locator('[name=description]').fill('Add a goodbye(name) function to src/greeting.js. It returns "Goodbye, <name>!". Add a small test next to the existing one.');
 await shot('request-new',560);await form.getByRole('button',{name:'Create request'}).click();await wait(1500);f=await settled();
 f=await press(f,'Start request');
 const until=async(what,test,minutes=12)=>{for(const end=Date.now()+minutes*60000;Date.now()<end;){const o=JSON.parse(factory('command','overview.get')).data;if(test(o))return o;await wait(2000);}throw Error('Waited too long for: '+what);};
 for(let i=0;;i++){f=await settled();if(await f.getByRole('button',{name:'Authorize this solution'}).count())break;if(i>300)throw Error('No solution was proposed');await wait(2000);}
 await shot('request-solution');await f.getByRole('button',{name:'Authorize this solution'}).click();await wait(1000);
 await page.getByRole('button',{name:'Authorize',exact:true}).click();await wait(1500);
 f=await go('overview');await until('a running agent',o=>o.running.length||o.workflow?.status==='COMPLETED');await wait(6000);await f.getByRole('button',{name:'Refresh'}).click();await wait(1500);f=await settled();await shot('overview-working',710);
 await until('delivery',o=>o.workflow?.status==='COMPLETED');await wait(9000);f=await go('overview');await shot('overview-delivered',710);
 await f.getByRole('button',{name:/Say goodbye|goodbye/i}).first().click({timeout:4000}).catch(e=>console.log('task page not opened',e.message.slice(0,80)));await wait(1500);f=await settled();await shot('task-delivered');
 console.log(execFileSync('git',['log','--oneline'],{cwd:app,encoding:'utf8'}));
}catch(e){console.error(e.stack||e);process.exitCode=1;await failed().then(()=>console.error('See '+join(root,'guide-failed.png')),()=>{});}
finally{
 try{if(existsSync(home))factory('runtime','stop');}catch(e){console.error('Stop the runtime yourself: factory runtime stop --data-home '+home);}
 await browser?.close().catch(()=>{});if(code?.pid)try{execFileSync('taskkill',['/PID',String(code.pid),'/T','/F'],{stdio:'ignore'});}catch{}
}
process.exit();
