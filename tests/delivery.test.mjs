import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Domain } from '../dist/domain/index.js';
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
