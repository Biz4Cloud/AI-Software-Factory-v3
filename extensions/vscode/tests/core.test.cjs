const {test}=require('node:test');
const assert=require('node:assert/strict');
const {mkdir,mkdtemp,writeFile,rm}=require('node:fs/promises');
const {join}=require('node:path');
const {tmpdir}=require('node:os');
const {Client,resolveCli,esc,button}=require('../src/core.cjs');
const {makePatch,render}=require('../src/views/task.cjs');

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
 const responses={'task.get':task,'workflow.get':{type:'PLAN',id:'p',status:'DRAFT'},'project.profiles':[{id:'development',name:'Dev',enabled:true,role:'development'}],'scheduler.status':{tasks:[]}};
 const body=await render({state:{taskId:task.id},command:async cmd=>responses[cmd]??[]});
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
