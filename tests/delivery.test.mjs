import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Domain, outsideScope } from '../dist/domain/index.js';
import { Reservations } from '../dist/engine/reservations.js';
import { GitDelivery } from '../dist/delivery/git.js';

const git=(path,...args)=>execFileSync('git',['-c','safe.bareRepository=all',...args],{cwd:path,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
function fixture(t, count=1) {
  const root=mkdtempSync(join(tmpdir(),'factory-git-')), db=new DatabaseSync(':memory:');
  t.after(()=>{db.close();rmSync(root,{recursive:true,force:true});});
  const domain=new Domain(db), reservations=new Reservations(db);
  const repositories=Array.from({length:count},(_,i)=>{
    const id='repo'+i,path=join(root,id);
    mkdirSync(join(path,'src'),{recursive:true});
    git(path,'init','-b','main');
    git(path,'config','user.email','factory-test@example.invalid');
    git(path,'config','user.name','Factory test');
    writeFileSync(join(path,'src','app.txt'),'baseline\n');
    writeFileSync(join(path,'other.txt'),'baseline\n');
    writeFileSync(join(path,'.gitignore'),'node_modules/\n');
    git(path,'add','.');git(path,'commit','-m','Baseline');
    return {id,path,kind:'project',baseline:git(path,'rev-parse','HEAD'),git:{branch:'main',remote:'origin',autoPush:false}};
  });
  const project={get:()=>({repositories})}, delivery=new GitDelivery(domain,project,reservations,root),cmd=(op,args)=>domain.execute(op,args);
  cmd('workflow.create',{id:'plan',title:'Git delivery',type:'PLAN'});
  cmd('task.create',{id:'work',workflowId:'plan',title:'Change source',description:'Implement source',
    scope:{writes:repositories.map(({id})=>({repoId:id,path:'src'})),resources:[]},deliverables:['Source'],
    acceptanceCriteria:[{id:'AC',description:'Confirmed result'}],executionMode:'DIRECT',primaryAgent:'developer'});
  cmd('workflow.approve',{id:'plan'});cmd('workflow.start',{id:'plan'});
  const start=async()=>{
    const attempt=cmd('attempt.create',{workflowId:'plan',taskId:'work',kind:'implementation',profileId:'developer'});
    cmd('attempt.start',{id:attempt.id});await delivery.beforeAttempt(attempt);return attempt;
  };
  const review=(submission,candidate,result='PASS')=>{
    const a=cmd('attempt.create',{workflowId:'plan',taskId:'work',kind:'verification',profileId:'reviewer'});
    cmd('attempt.start',{id:a.id});cmd('attempt.finish',{id:a.id,outcome:'SUCCEEDED'});
    const approval={candidateDigest:candidate.digest,commitMessage:'Implement source'};
    cmd('task.review',{id:'work',submissionId:submission.id,attemptId:a.id,result,...approval});
    return approval;
  };
  const submit=async attempt=>{
    await delivery.afterAttempt(attempt);
    cmd('attempt.finish',{id:attempt.id,outcome:'SUCCEEDED'});
    const submission=cmd('task.submit',{id:'work',outcome:'Implemented',evidence:['source']});
    const candidate=await delivery.capture('work',submission.id);
    assert.equal(candidate.status,'READY',candidate.reason);
    cmd('task.candidate',{id:'work',submissionId:submission.id,candidateDigest:candidate.digest,changes:candidate.repos});
    cmd('task.check',{id:'work',submissionId:submission.id,criterionId:'AC',result:'PASS',evidence:'Reviewed source'});
    const approval=review(submission,candidate);
    return {submission,candidate,approval};
  };
  return {root,db,domain,reservations,project,delivery,repositories,cmd,start,submit,review};
}

test('reviewed explicit Git paths commit and preserve unrelated staging and ignored outputs',async t=>{
  const f=fixture(t),{path}=f.repositories[0];
  writeFileSync(join(path,'other.txt'),'human staged\n');git(path,'add','other.txt');
  mkdirSync(join(path,'src','node_modules'));writeFileSync(join(path,'src','node_modules','cache'),'cache');
  const a=await f.start();
  writeFileSync(join(path,'src','app.txt'),'new implementation\n');
  writeFileSync(join(path,'src','new.txt'),'new file\n');
  const {submission,candidate,approval}=await f.submit(a);
  assert.deepEqual(candidate.repos[0].entries.map(e=>e.path),['src/app.txt','src/new.txt']);
  await f.delivery.verifyCandidate('work',submission.id);
  assert.throws(()=>f.cmd('task.accept',{id:'work'}),{code:'DELIVERY_PENDING'});
  const result=await f.delivery.deliver('work',submission.id,approval);
  assert.equal(result.status,'PASS',result.reason);
  assert.deepEqual(git(path,'diff-tree','--no-commit-id','--name-only','-r','HEAD').split('\n'),['src/app.txt','src/new.txt']);
  assert.equal(git(path,'log','-1','--format=%B'),'Implement source');
  assert.equal(git(path,'diff','--cached','--name-only'),'other.txt');
  assert.equal(readFileSync(join(path,'src','node_modules','cache'),'utf8'),'cache');
  const head=git(path,'rev-parse','HEAD');
  assert.equal((await f.delivery.deliver('work',submission.id,approval)).repositories[0].commit,head);
  assert.equal(git(path,'rev-parse','HEAD'),head);
  f.cmd('task.delivery',{id:'work',submissionId:submission.id,result:'PASS'});f.cmd('task.accept',{id:'work'});
});

test('candidate staleness and latest independent review block delivery, without committing',async t=>{
  const f=fixture(t),{path,baseline}=f.repositories[0],a=await f.start();
  writeFileSync(join(path,'src','app.txt'),'reviewed\n');
  const {submission,candidate,approval}=await f.submit(a);
  writeFileSync(join(path,'src','app.txt'),'changed after review\n');
  await assert.rejects(f.delivery.verifyCandidate('work',submission.id),/stale/);
  const result=await f.delivery.deliver('work',submission.id,approval);
  assert.equal(result.status,'BLOCKED');assert.match(result.reason,/stale/);
  assert.equal(git(path,'rev-parse','HEAD'),baseline);
  writeFileSync(join(path,'src','app.txt'),'reviewed\n');
  f.review(submission,candidate,'BLOCKED');
  await assert.rejects(f.delivery.deliver('work',submission.id,approval),/Independent approved/);
});

test('partial multi-repository delivery retains commit and retries affected push only',async t=>{
  const f=fixture(t,2),[left,right]=f.repositories;
  const remote=join(f.root,'remote.git');
  right.git.autoPush=true;git(right.path,'remote','add','origin',remote);
  const a=await f.start();
  for(const {path} of f.repositories)writeFileSync(join(path,'src','app.txt'),'reviewed\n');
  const {submission,approval}=await f.submit(a);
  const blocked=await f.delivery.deliver('work',submission.id,approval);
  assert.equal(blocked.status,'BLOCKED');
  assert.equal(blocked.repositories[0].status,'COMMITTED');assert.equal(blocked.repositories[1].stage,'PUSH');
  const heads=f.repositories.map(r=>git(r.path,'rev-parse','HEAD'));
  git(f.root,'init','--bare','--initial-branch=main',remote);
  const restarted=new GitDelivery(f.domain,f.project,f.reservations,f.root);
  restarted.reconcileReservations();
  const result=await restarted.deliver('work',submission.id,approval);
  assert.equal(result.status,'PASS',result.reason);assert.equal(result.repositories[1].status,'PUSHED');
  assert.deepEqual(f.repositories.map(r=>git(r.path,'rev-parse','HEAD')),heads);
  assert.equal(git(remote,'rev-parse','refs/heads/main'),heads[1]);
});

test('production-triggering automatic push is blocked before mutation',async t=>{
  const f=fixture(t),repo=f.repositories[0];
  repo.git.autoPush=true;repo.git.pushTriggersProduction=true;
  const a=await f.start();writeFileSync(join(repo.path,'src','app.txt'),'reviewed\n');
  const {submission,approval}=await f.submit(a);
  const result=await f.delivery.deliver('work',submission.id,approval);
  assert.equal(result.status,'BLOCKED');assert.match(result.reason,/production/);
  assert.equal(git(repo.path,'rev-parse','HEAD'),repo.baseline);
});

test('an empty reviewed candidate becomes stale when source changes',async t=>{
 const f=fixture(t),{path,baseline}=f.repositories[0],a=await f.start();
 const {submission,approval}=await f.submit(a);
 writeFileSync(join(path,'src','app.txt'),'late change');
 const result=await f.delivery.deliver('work',submission.id,approval);
 assert.equal(result.status,'BLOCKED');assert.match(result.reason,/stale/);
 assert.equal(git(path,'rev-parse','HEAD'),baseline);
});

test('owner reads line counts and diffs of the exact submission, before and after delivery',async t=>{
  const f=fixture(t),{path}=f.repositories[0];
  writeFileSync(join(path,'src','old.txt'),'one\ntwo\n');git(path,'add','.');git(path,'commit','-m','More');f.repositories[0].baseline=git(path,'rev-parse','HEAD');
  const none=await f.delivery.changes('work');assert.equal(none.available,false);assert.match(none.reason,/Nothing has been submitted/);
  const a=await f.start();
  writeFileSync(join(path,'src','app.txt'),'baseline\nsecond\nthird\n');
  writeFileSync(join(path,'src','new file ş.txt'),'x\n');
  writeFileSync(join(path,'src','image.bin'),Buffer.from([0,1,2,0,255]));
  rmSync(join(path,'src','old.txt'));
  const {submission,approval}=await f.submit(a);
  const expected=[
    {path:'src/app.txt',change:'MODIFIED',added:2,removed:0,binary:false},
    {path:'src/image.bin',change:'ADDED',added:null,removed:null,binary:true},
    {path:'src/new file ş.txt',change:'ADDED',added:1,removed:0,binary:false},
    {path:'src/old.txt',change:'DELETED',added:0,removed:2,binary:false}];
  const head=git(path,'rev-parse','HEAD');
  const before=await f.delivery.changes('work');
  assert.equal(before.available,true,before.reason);assert.equal(before.submissionId,submission.id);
  assert.deepEqual(before.repositories,[{repoId:'repo0',commit:undefined,files:expected}]);
  const {diff,truncated}=await f.delivery.fileDiff('work','repo0','src/app.txt');
  assert.match(diff,/^\+second$/m);assert.equal(truncated,false);
  await assert.rejects(f.delivery.fileDiff('work','repo0','other.txt'),/not part of the submitted change/);
  await assert.rejects(f.delivery.fileDiff('work','repo0','../secret'),/not part of the submitted change/);
  // A later edit of the working copy is not part of what was submitted. Reading changes nothing.
  const content=readFileSync(join(path,'src','app.txt'));
  writeFileSync(join(path,'src','app.txt'),'edited later\n');
  assert.deepEqual((await f.delivery.changes('work')).repositories[0].files,expected);
  writeFileSync(join(path,'src','app.txt'),content);
  assert.equal(git(path,'rev-parse','HEAD'),head);assert.equal(git(path,'diff','--cached','--name-only'),'');
  const result=await f.delivery.deliver('work',submission.id,approval);assert.equal(result.status,'PASS',result.reason);
  const commit=git(path,'rev-parse','HEAD');
  const after=await f.delivery.changes('work');
  assert.deepEqual(after.repositories,[{repoId:'repo0',commit,files:expected}]);
  assert.deepEqual(f.delivery.commits(submission.id),[{repoId:'repo0',commit}]);
  // Records from before the tree was stored still work once delivered.
  const row=f.db.prepare('SELECT body FROM git_candidates WHERE id=?').get(submission.id),old=JSON.parse(row.body);delete old.repos[0].tree;
  f.db.prepare('UPDATE git_candidates SET body=? WHERE id=?').run(JSON.stringify(old),submission.id);
  assert.deepEqual((await f.delivery.changes('work')).repositories[0].files,expected);
  f.db.prepare('DELETE FROM git_deliveries').run();
  const unavailable=await f.delivery.changes('work');assert.equal(unavailable.available,false);assert.match(unavailable.reason,/before line counts/);
});

test('a subfolder of a repository is refused before work starts, because its changes would never be recognised',async t=>{
  const f=fixture(t);f.repositories[0].path=join(f.repositories[0].path,'src');
  await assert.rejects(f.start(),/subfolder src\/ of a Git repository/);
});

test('a change of hundreds of files is recorded and committed',async t=>{
  const f=fixture(t),{path}=f.repositories[0],a=await f.start(),folder='a-folder-with-a-rather-long-name-'.repeat(3);
  mkdirSync(join(path,'src',folder));
  for(let i=0;i<400;i++)writeFileSync(join(path,'src',folder,'file ['+i+'] ü.txt'),String(i));
  const {submission,candidate,approval}=await f.submit(a);
  assert.equal(candidate.repos[0].entries.length,400);assert.match(candidate.repos[0].entries[0].after,/^100644 blob [0-9a-f]{40}$/);assert.equal(candidate.repos[0].entries[0].before,null);
  const result=await f.delivery.deliver('work',submission.id,approval);
  assert.equal(result.status,'PASS',result.reason);assert.equal(git(path,'status','--porcelain'),'');
});

test('a held index lock delays a delivery, and one that lasted can be finished after later commits',async t=>{
  const f=fixture(t),{path}=f.repositories[0],lock=join(path,'.git','index.lock');
  let a=await f.start();writeFileSync(join(path,'src','app.txt'),'one\n');
  const {submission,approval}=await f.submit(a);
  writeFileSync(lock,'');
  const blocked=await f.delivery.deliver('work',submission.id,approval);
  assert.equal(blocked.status,'BLOCKED');assert.match(blocked.reason,/another Git program is using the repository \(index\.lock\)/);assert.equal(blocked.repositories[0].stage,'INDEX');
  rmSync(lock);writeFileSync(join(path,'other.txt'),'later\n');git(path,'commit','-qm','Later work','--','other.txt');
  writeFileSync(lock,'');setTimeout(()=>rmSync(lock),400);
  const result=await f.delivery.deliver('work',submission.id,approval);
  assert.equal(result.status,'PASS',result.reason);assert.equal(git(path,'status','--porcelain'),'');assert.equal(git(path,'log','--format=%s').split('\n').length,3);
});

test('a file changed outside the planned scope is reviewed and committed with the task, and leaves it when it is undone',async t=>{
  const f=fixture(t),{path}=f.repositories[0],finish=async a=>{await f.delivery.afterAttempt(a);f.cmd('attempt.finish',{id:a.id,outcome:'SUCCEEDED'});};
  let a=await f.start();writeFileSync(join(path,'src','app.txt'),'done\n');writeFileSync(join(path,'other.txt'),'needed\n');await finish(a);
  const first=f.cmd('task.submit',{id:'work',outcome:'Done'}),sent=await f.delivery.capture('work',first.id);
  assert.equal(sent.status,'READY',sent.reason);assert.deepEqual(sent.repos[0].outside,['other.txt']);
  // Sent back by the review: the correction does not touch the file again, and it still belongs to the change.
  f.cmd('task.candidate',{id:'work',submissionId:first.id,candidateDigest:sent.digest,changes:{repositories:sent.repos}});
  assert.deepEqual(outsideScope(f.domain.get('submission',first.id)),[{repoId:'repo0',path:'other.txt'}]);
  f.review(first,sent,'FAIL');a=await f.start();writeFileSync(join(path,'src','app.txt'),'corrected\n');
  const {submission,candidate,approval}=await f.submit(a);
  assert.deepEqual(candidate.repos[0].entries.map(e=>e.path),['other.txt','src/app.txt']);
  // A change after the review makes the reviewed result stale, as for every other file.
  writeFileSync(join(path,'other.txt'),'later\n');await assert.rejects(f.delivery.verifyCandidate('work',submission.id),/stale/);
  writeFileSync(join(path,'other.txt'),'needed\n');await f.delivery.verifyCandidate('work',submission.id);
  const result=await f.delivery.deliver('work',submission.id,approval);assert.equal(result.status,'PASS',result.reason);
  assert.deepEqual(git(path,'diff-tree','--no-commit-id','--name-only','-r','HEAD').split('\n'),['other.txt','src/app.txt']);assert.equal(git(path,'status','--porcelain'),'');
  f.cmd('task.reopen',{id:'work',reason:'Again'});a=await f.start();writeFileSync(join(path,'src','app.txt'),'again\n');writeFileSync(join(path,'other.txt'),'mistake\n');await finish(a);
  git(path,'checkout','--','other.txt');const last=f.cmd('task.submit',{id:'work',outcome:'Undone'}),c=await f.delivery.capture('work',last.id);
  assert.equal(c.status,'READY',c.reason);assert.equal(c.repos[0].outside,undefined);assert.deepEqual(c.repos[0].entries.map(e=>e.path),['src/app.txt']);
});

test('what an agent staged is reviewed and committed like every other change',async t=>{
  const f=fixture(t),{path}=f.repositories[0],a=await f.start();
  git(path,'mv','src/app.txt','src/moved.txt');writeFileSync(join(path,'src','new.txt'),'staged\n');git(path,'add','src/new.txt');writeFileSync(join(path,'src','new.txt'),'staged, then edited\n');
  writeFileSync(join(path,'src','gone.txt'),'x\n');git(path,'add','src/gone.txt');rmSync(join(path,'src','gone.txt'));git(path,'rm','-q','other.txt');
  const {submission,candidate,approval}=await f.submit(a);
  assert.deepEqual(candidate.repos[0].entries.map(e=>e.path),['other.txt','src/app.txt','src/moved.txt','src/new.txt']);assert.deepEqual(candidate.repos[0].outside,['other.txt']);
  const result=await f.delivery.deliver('work',submission.id,approval);assert.equal(result.status,'PASS',result.reason);
  assert.equal(git(path,'show','HEAD:src/new.txt'),'staged, then edited');assert.equal(git(path,'show','HEAD:src/moved.txt'),'baseline');
  git(path,'reset','-q','--','src/gone.txt');assert.equal(git(path,'status','--porcelain'),'');
});

test('tasks that run at the same time do not stop each other over a file outside their scope; the first submitted result takes it',async t=>{
  const f=fixture(t),{path}=f.repositories[0];
  const side=(id,write)=>{f.cmd('task.create',{id,workflowId:'plan',title:id,description:id,scope:{writes:[{repoId:'repo0',path:write}]},deliverables:['x'],acceptanceCriteria:[{id:'a',description:'x'}],executionMode:'DIRECT',primaryAgent:'developer'});f.cmd('workflow.approve',{id:'plan',taskIds:[id]});};
  side('side','docs');
  const b=f.cmd('attempt.create',{workflowId:'plan',taskId:'side',kind:'implementation',profileId:'developer'});
  const a=await f.start();f.cmd('attempt.start',{id:b.id});await f.delivery.beforeAttempt(b);
  writeFileSync(join(path,'src','app.txt'),'done\n');writeFileSync(join(path,'other.txt'),'shared\n');
  const {submission,candidate,approval}=await f.submit(a);assert.deepEqual(candidate.repos[0].outside,['other.txt']);
  await f.delivery.afterAttempt(b);f.cmd('attempt.finish',{id:b.id,outcome:'SUCCEEDED'});
  const s=f.cmd('task.submit',{id:'side',outcome:'Done'}),other=await f.delivery.capture('side',s.id);
  assert.equal(other.status,'READY',other.reason);assert.deepEqual(other.repos[0].entries,[]);
  // Approved work that starts later cannot explain the file; work that ran at the same time and may write it does.
  side('later','other.txt');f.cmd('task.start',{id:'later'});assert.equal((await f.delivery.unexpected('work')).length,1);
  f.db.prepare("UPDATE domain_records SET body=json_set(body,'$.startedAt','2000-01-01T00:00:00.000Z') WHERE id='later'").run();assert.deepEqual(await f.delivery.unexpected('work'),[]);
  const result=await f.delivery.deliver('work',submission.id,approval);assert.equal(result.status,'PASS',result.reason);assert.equal(git(path,'status','--porcelain'),'');
});

test('a file with changes of the owner that a task changed outside its scope stops the submission until the owner keeps it',async t=>{
  const f=fixture(t),{path}=f.repositories[0];writeFileSync(join(path,'other.txt'),'owner\n');
  const a=await f.start();writeFileSync(join(path,'src','app.txt'),'done\n');git(path,'add','other.txt');
  await f.delivery.afterAttempt(a);assert.deepEqual(await f.delivery.unexpected('work'),[]);
  rmSync(join(path,'other.txt'));git(path,'add','other.txt');await f.delivery.afterAttempt(a);f.cmd('attempt.finish',{id:a.id,outcome:'SUCCEEDED'});
  const s=f.cmd('task.submit',{id:'work',outcome:'Done'}),capture=()=>f.delivery.capture('work',s.id);
  assert.equal((await capture()).reason,'Files outside the approved scope were changed: repo0:other.txt');
  await assert.rejects(f.delivery.keepUnexpected('work',' '),/reason/);
  assert.deepEqual((await f.delivery.keepUnexpected('work','Mine')).kept,[{repoId:'repo0',path:'other.txt'}]);
  const c=await capture();assert.equal(c.status,'READY',c.reason);assert.deepEqual(c.repos[0].entries.map(e=>e.path),['src/app.txt']);
});
