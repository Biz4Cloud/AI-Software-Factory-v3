const {test}=require('node:test');
const assert=require('node:assert/strict');
const {mkdir,mkdtemp,writeFile,rm}=require('node:fs/promises');
const {join}=require('node:path');
const {tmpdir}=require('node:os');
const {Client,resolveCli,esc,button}=require('../src/core.cjs');
const {makePatch,render,handle}=require('../src/views/task.cjs');

test('structured CLI client uses node + argv and temporary JSON file; no shell parsing',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'factory UI '));
 try{
  const path=join(dir,'cli.cjs');
  await writeFile(path,"const fs=require('node:fs'); const argv=process.argv.slice(2);const payload=JSON.parse(fs.readFileSync(argv.at(-1),'utf8'));console.log(JSON.stringify({ok:true,data:{argv:argv.slice(0,-2),payload}}));");
  const client=new Client(()=>({cliPath:path,nodePath:process.execPath,dataHome:'HOME WITH SPACES'}));
  const data=await client.call('task.edit',{id:'a & b',patch:{description:'!" shell <text>'}});
  assert.deepEqual(data.argv,['--data-home','HOME WITH SPACES','command','task.edit']);
  assert.equal(data.payload.patch.description,'!" shell <text>');
 }finally{await rm(dir,{recursive:true,force:true});}
});
test('task definition form has all fields, keeps identity read-only and escapes stored content',async()=>{
 const task={id:'t',workflowId:'p',title:'<script>evil</script>',description:'A',scope:{writes:[],resources:[]},deliverables:['a'],acceptanceCriteria:[{id:'one',description:'Deliver'}],executionMode:'DIRECT',primaryAgent:'development',humanAcceptance:false,approved:false,status:'PENDING'};
 const responses={'task.get':task,'workflow.get':{type:'PLAN',id:'p',status:'DRAFT'},'task.list':[task,{id:'first',title:'First',status:'PENDING',dependencies:[]}],'project.profiles':[{id:'development',name:'Dev',enabled:true,role:'development'}],'scheduler.status':{tasks:[]}};
 const body=await render({state:{taskId:task.id,taskTabs:{t:'Definition'}},command:async cmd=>responses[cmd]??[]});
 for(const id of ['id','title','description','references','scopeDescription','scopeResources','outOfScope','deliverables','dependencies','executionMode','primaryAgent','contributingAgents','reviewRequirements','humanAcceptance'])assert(body.includes('name="'+id+'"'),id);
 assert(body.includes('name="id" data-kind="text" value="t" readonly'));
 assert(body.includes('data-rows="scopeWrites"'));assert(body.includes('data-rows="acceptanceCriteria"'));
 assert.deepEqual(makePatch({...task,scopeDescription:'Scope line',scopeWrites:[{repoId:'repo',path:'path with space'}],scopeResources:['exclusive']} ).scope,{description:'Scope line',writes:[{repoId:'repo',path:'path with space'}],resources:['exclusive']});
 assert(!body.includes('<script>evil</script>'));
 assert(!Object.hasOwn(makePatch(task),'id'));
 assert.equal(esc('<"&'), '&lt;&quot;&amp;');
 assert(!button('A',{value:'"><script>'}).includes('<script>'));
});
test('an absolute path to the Windows npm shim resolves to the engine entry point',{skip:process.platform==='win32'?false:'Windows shim only'},async()=>{
 const dir=await mkdtemp(join(tmpdir(),'factory npm '));
 try{
  const dist=join(dir,'node_modules','ai-software-factory','dist','cli'),entry=join(dist,'main.js');
  await mkdir(dist,{recursive:true});await writeFile(entry,'');await writeFile(join(dir,'factory.cmd'),'');
  for(const cli of ['factory.cmd','factory'])assert.equal(resolveCli(join(dir,cli)).cli,entry);
 }finally{await rm(dir,{recursive:true,force:true});}
});

test('an approved task changes only with a reason; an untouched or renamed one needs none',async()=>{
 const task={id:'t',updatedAt:'1',approved:true,title:'A',description:'D',scope:{writes:[{repoId:'r',path:'a'}],resources:[]},deliverables:['x'],acceptanceCriteria:[{id:'1',description:'c'}],dependencies:['b','a'],executionMode:'DIRECT',primaryAgent:'p',humanAcceptance:false};
 const edits=[],ctx={state:{},command:async(cmd,input)=>cmd==='task.get'?task:edits.push(input)};
 const values={...task,scopeWrites:task.scope.writes,scopeResources:[],scopeDescription:''},save=v=>handle(ctx,{action:'saveTask',taskId:'t',updatedAt:'1',values:v});
 await save({...values,title:'B'});assert.equal(edits[0].ownerAuthorized,false);
 await assert.rejects(save({...values,description:'New'}),/why/);assert.equal(edits.length,1);
 await save({...values,description:'New',amendmentReason:' because '});assert.equal(edits[1].ownerAuthorized,true);assert.equal(edits[1].reason,'because');
 await assert.rejects(handle(ctx,{action:'saveTask',taskId:'t',updatedAt:'0',values}),/changed since/);
});
test('decisions: explained options with the recommended one; own words win; an empty answer is refused',async()=>{
 const view=require('../src/views/decisions.cjs'),sent=[];
 const d={id:'d',workflowId:'w',taskId:'t',question:'Q <?>',options:['A','B'],optionDetails:[{label:'A',description:'About A'}],recommendedOption:'A',recommendation:'Because',status:'PENDING',createdAt:new Date().toISOString()};
 const data={'decision.list':[d,{...d,id:'o',status:'ANSWERED',answer:'Old answer',question:'Old'}],'task.list':[{id:'t',title:'T',dependencies:[]},{id:'u',title:'After',dependencies:['t']}],'workflow.list':[{id:'w',title:'W'}]};
 const ctx={state:{},command:async(cmd,input)=>cmd==='decision.answer'?sent.push(input.answer):data[cmd]},body=await view.render(ctx);
 assert.match(body,/Q &lt;\?&gt;/);assert.match(body,/About A.*Because.*Recommended/);assert.match(body,/After/);assert.match(body,/Old answer/);
 const answer=values=>view.handle(ctx,{action:'answerDecision',decisionId:'d',values});
 await answer({option:'B',answer:' '});await answer({option:'B',answer:'Mine'});assert.deepEqual(sent,['B','Mine']);await assert.rejects(answer({answer:''}),/Choose/);
});
