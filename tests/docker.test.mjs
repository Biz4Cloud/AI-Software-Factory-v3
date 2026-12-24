import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {Domain} from '../dist/domain/index.js';
import {ProjectConfigStore} from '../dist/project/config.js';
import {Scheduler} from '../dist/engine/scheduler.js';
import {TaskMcp} from '../dist/mcp/task.js';
import {ProcessSupervisor} from '../dist/runtime/process.js';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,rmSync,utimesSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {writeWorkerGitConfig,DockerWorkerRunner,workerLayout,assistanceYields,isLocalEndpoint,routeCandidates,isFactoryMcpRejection} from '../dist/runtime/docker.js';

test('worker layout maps multiple repositories, references never writable and nonwriting contexts read-only',()=>{
 const config={repositories:[{id:'main',path:'/project/main',kind:'project',baseline:'a'},{id:'template',path:'/references/template',kind:'reference',baseline:'b'}]};
 assert.deepEqual(workerLayout(config,true),{repositories:[{id:'main',path:'/workspace/main',kind:'project',baseline:'a'},{id:'template',path:'/workspace/template',kind:'reference',baseline:'b'}],cwd:'/workspace/main',mounts:[{source:'/project/main',target:'/workspace/main',readOnly:false},{source:'/references/template',target:'/workspace/template',readOnly:true}]});
 assert(workerLayout(config,false).mounts.every(m=>m.readOnly));
});
test('no Docker executable produces genuine unavailable capability without creating a container',async()=>{
 const db=new DatabaseSync(':memory:');try{
  const domain=new Domain(db),project=new ProjectConfigStore(db),scheduler=new Scheduler(domain,project);
  const runner=new DockerWorkerRunner(new ProcessSupervisor(db),project,new TaskMcp(scheduler),{dataHome:process.cwd(),mcpUrl:'http://127.0.0.1/mcp',executable:'/nonexistent/factory-docker'});
  const capability=await runner.probe();assert.equal(capability.available,false);assert.match(capability.reason,/not found/);
  assert.deepEqual(runner.list(),[]);assert.equal(runner.owns('absent'),false);
 }finally{db.close();}
});
test('assistance yields only a running requester blocked by its own reservation/capacity with explicit continuation',()=>{
 const db=new DatabaseSync(':memory:');try{
  const d=new Domain(db),p=new ProjectConfigStore(db),s=new Scheduler(d,p);
  p.configure({repositories:[{id:'repo',path:process.cwd(),kind:'project',baseline:'fixture',git:{autoPush:false}}],execution:{capacity:1}});
  d.execute('workflow.create',{id:'plan',type:'PLAN',title:'Plan'});
  d.execute('task.create',{id:'task',workflowId:'plan',title:'Task',description:'Task',scope:{writes:[{repoId:'repo',path:'src'}]},deliverables:['Task'],acceptanceCriteria:[{id:'a',description:'Deliver'}],executionMode:'DIRECT',primaryAgent:'development'});
  d.execute('workflow.approve',{id:'plan'});d.execute('workflow.start',{id:'plan'});const [a]=s.schedule();
  s.requestAssistance(a,{profileId:'devops',desiredResult:'Fix build',writes:[{repoId:'repo',path:'src/build'}]});
  assert.deepEqual(assistanceYields(s),[]);
  s.report(a,'report_continuation',{completed:'Prepared build',outstanding:'Need helper',reason:'Yield'});
  assert.deepEqual(assistanceYields(s),[a.id]);
  s.settle(a.id,'CANCELLED','Yield for assistance');assert.deepEqual(assistanceYields(s),[]);
  const helper=s.admit()[0];assert.equal(helper.kind,'assistance');
  s.report(helper,'report_continuation',{completed:'Diagnosed',outstanding:'Need decision',reason:'Owner decision'});
  d.execute('decision.create',{id:'helper-decision',workflowId:'plan',taskId:'task',question:'Choose fix'});
  s.settle(helper.id,'CANCELLED','Owner decision wait');assert.equal(s.schedule().length,0);
  d.execute('decision.answer',{id:'helper-decision',answer:'Proceed'});
  const [continuedHelper]=s.schedule();assert.equal(continuedHelper.kind,'assistance');assert.equal(continuedHelper.details.resumeAttemptId,helper.id);
  s.report(continuedHelper,'report_assistance_result',{result:'Build fixed'});s.settle(continuedHelper.id,'SUCCEEDED');
  const [continuedPrimary]=s.schedule();assert.equal(continuedPrimary.kind,'implementation');assert.equal(continuedPrimary.details.resumeAttemptId,a.id);
  assert.equal(s.intent(continuedPrimary).continuation.assistance[0].content.result,'Build fixed');
 }finally{db.close();}
});

test('settled owner-decision continuation releases capacity and resumes after answer',()=>{
 const db=new DatabaseSync(':memory:');try{
  const d=new Domain(db),p=new ProjectConfigStore(db),s=new Scheduler(d,p);
  p.configure({repositories:[{id:'repo',path:process.cwd(),kind:'project',baseline:'fixture',git:{autoPush:false}}],execution:{capacity:1}});
  d.execute('workflow.create',{id:'plan',type:'PLAN',title:'Plan'});
  d.execute('task.create',{id:'task',workflowId:'plan',title:'Task',description:'Task',scope:{writes:[{repoId:'repo',path:'src'}]},deliverables:['Task'],acceptanceCriteria:[{id:'a',description:'Deliver'}],executionMode:'DIRECT',primaryAgent:'development'});
  d.execute('workflow.approve',{id:'plan'});d.execute('workflow.start',{id:'plan'});const [a]=s.schedule();
  s.report(a,'report_continuation',{completed:'Investigated',outstanding:'Apply decision',reason:'Owner decision'});
  d.execute('decision.create',{id:'answer',workflowId:'plan',taskId:'task',question:'Choose option'});
  s.settle(a.id,'CANCELLED','Owner decision wait');assert.equal(s.reservations.list().length,0);assert.equal(s.schedule().length,0);
  d.execute('decision.answer',{id:'answer',answer:'Option A'});
  const [resumed]=s.schedule();assert.equal(resumed.taskId,'task');assert.equal(resumed.details.resumeAttemptId,a.id);
  assert.equal(s.intent(resumed).continuation.prior.completed,'Investigated');assert.equal(s.schedule().length,0);
 }finally{db.close();}
});
test('only a local daemon endpoint and the Factory MCP rejection select a worker route',()=>{
 assert(isLocalEndpoint('unix:///var/run/docker.sock'));assert(isLocalEndpoint('npipe:////./pipe/dockerDesktopLinuxEngine'));
 for(const remote of ['tcp://10.0.0.5:2375','ssh://user@host'])assert(!isLocalEndpoint(remote));
 const [host,bridge]=routeCandidates('http://127.0.0.1:4100/mcp');
 assert.deepEqual([host.route,host.url,host.network],['host-network','http://127.0.0.1:4100/mcp',['--network','host']]);
 assert.deepEqual([bridge.route,bridge.url],['bridge','http://host.docker.internal:4100/mcp']);
 assert(isFactoryMcpRejection(401,'{"error":{"message":"Invalid or expired attempt credential"}}'));
 assert(!isFactoryMcpRejection(401,'proxy login required'));assert(!isFactoryMcpRejection(200,'Invalid or expired attempt credential'));
});
test('worker line-ending default yields to the repository setting',async()=>{
 const home=mkdtempSync(join(tmpdir(),'factory-git-')),repo=join(home,'repo');
 try{
  await writeWorkerGitConfig(home,'false');await writeWorkerGitConfig(home,'true'); // a resumed session keeps its file
  const env={...process.env,HOME:home};delete env.GIT_CONFIG_GLOBAL;delete env.XDG_CONFIG_HOME;
  const git=(...args)=>execFileSync('git',args,{cwd:repo,env,encoding:'utf8',stdio:['ignore','pipe','ignore']}).trim();
  execFileSync('git',['init','-q',repo],{env});
  assert.equal(git('config','--get','core.autocrlf'),'false');
  git('config','core.autocrlf','true');writeFileSync(join(repo,'f.txt'),'a\r\nb\r\n');git('add','f.txt');
  git('-c','user.name=t','-c','user.email=t@example.invalid','commit','-qm','x');
  utimesSync(join(repo,'f.txt'),new Date(0),new Date(0)); // force a content comparison
  assert.equal(git('status','--porcelain'),'');
 }finally{rmSync(home,{recursive:true,force:true});}
});

test('a worker whose end Docker could not confirm is settled when Docker answers again, whatever its labels contain',async()=>{
 const db=new DatabaseSync(':memory:'),home=mkdtempSync(join(tmpdir(),'factory-late-'));try{
  const project=new ProjectConfigStore(db),runner=new DockerWorkerRunner(new ProcessSupervisor(db),project,new TaskMcp(new Scheduler(new Domain(db),project)),{dataHome:home,mcpUrl:'http://127.0.0.1/mcp'});
  const owner=runner.owner,id='c'.repeat(64),calls=[];let up=false,exists=true;
  runner.docker=async args=>{
   if(!up)throw Error('daemon down');calls.push(args[1]);
   if(args[1]==='ls')return exists?id:'';if(args[1]==='rm'){exists=false;return '';}
   if(args[1]==='inspect')return JSON.stringify(id)+'\n'+JSON.stringify({'license':'MIT|Apache\nBSD','io.ai-software-factory.instance':owner,'io.ai-software-factory.attempt':'a'})+'\n'+JSON.stringify({Running:false,Status:'exited'});
  };
  db.prepare('INSERT INTO docker_attempts VALUES (?,?)').run('a',JSON.stringify({attemptId:'a',name:'n',owner,containerId:id,state:'RUNNING',sessionDir:home,endpoint:'npipe://x'}));
  assert.equal((await runner.reconcile())[0].settled,false);assert.equal(runner.get('a').state,'BLOCKED');assert.equal(runner.unconfirmed(),true);
  up=true;const [r]=await runner.reconcile(true);assert.equal(r.settled,true,r.reason);assert(calls.includes('rm'));assert.equal(runner.unconfirmed(),false);assert.deepEqual(await runner.reconcile(true),[]);
 }finally{db.close();rmSync(home,{recursive:true,force:true});}
});
