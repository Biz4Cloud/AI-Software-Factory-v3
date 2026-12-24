import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {DatabaseSync} from 'node:sqlite';
import {Domain} from '../dist/domain/index.js';
import {ProjectConfigStore} from '../dist/project/config.js';
import {Scheduler} from '../dist/engine/scheduler.js';
import {PlanWorkflow} from '../dist/workflows/plan.js';
import {WorkRequests} from '../dist/workflows/request.js';
import {overview} from '../dist/engine/overview.js';

// The extension pages are drawn from the engine's own records here, so both sides must agree on them.
const require=createRequire(import.meta.url),view=name=>require('../extensions/vscode/src/views/'+name+'.cjs');
const text=html=>html.replace(/<[^>]*>/g,' ').replace(/\s+/g,' ');
const define=(id,o={})=>({id,title:'Task '+id,description:id,scope:{writes:[]},deliverables:[id],acceptanceCriteria:[{id:'a',description:'Works'}],executionMode:'DIRECT',primaryAgent:'development',...o});
function world(blockers={}){
 const db=new DatabaseSync(':memory:'),d=new Domain(db),p=new ProjectConfigStore(db);
 p.configure({repositories:[{id:'repo',path:process.cwd(),kind:'project',baseline:'fixture',git:{autoPush:false}}]});
 const s=new Scheduler(d,p,undefined,t=>blockers[t.id]??[]),plans=new PlanWorkflow(d,p,s),requests=new WorkRequests(d,s);
 const read=()=>overview(d,p,s,{session:()=>({}),commits:()=>[]});
 const call=(c,i={})=>c==='overview.get'?read():c.startsWith('plan.')?plans.dispatch(c,i):c.startsWith('request.')?requests.execute(c,i):c.startsWith('scheduler.')?s.dispatch(c,i):c.startsWith('project.')?p.dispatch(c,i):c==='session.logs'||c==='session.list'||c==='session.containers'?[]:c==='delivery.changes'?{available:false}:d.execute(c,i);
 const sent=[],context=(state,answer=true)=>({state:{runtime:{state:'RUNNING'},overview:{...read(),readiness:{claude:null,worker:null}},...state},command:async(c,i)=>{sent.push([c,i]);return structuredClone(call(c,i));},
  vscode:{window:{showWarningMessage:async(t,o,label)=>answer?label:undefined,showInputBox:async()=>'Because'}}});
 const run=id=>d.list('attempt',{taskId:id}).findLast(a=>a.status==='RUNNING');
 const submit=(id,checks='PASS')=>{const a=run(id);s.report(a,'submit',{outcome:'done',checks:[{criterionId:'a',result:checks}]});return s.settle(a.id,'SUCCEEDED');};
 const deliver=id=>{submit(id);d.execute('task.accept',{id});};
 const plan=(tasks,o={},approve)=>{call('plan.import',{id:'plan',title:'Plan',sourceRef:'x',tasks,...o});call('plan.approve',{id:'plan',...(approve?{taskIds:approve}:{})});call('plan.start',{id:'plan'});return s.schedule();};
 return {db,d,p,s,call,context,sent,run,submit,deliver,plan,wait:id=>s.taskWaiting(d.get('task',id)),codes:id=>s.taskWaiting(d.get('task',id)).reasons.map(r=>r.code),status:id=>d.get('task',id).status,flow:()=>d.get('workflow','plan')};
}

test('a cancelled task leaves the scope, so the rest of the plan can finish; the owner can also cancel the whole plan',async()=>{
 const w=world();w.plan([define('t'),define('u'),define('v',{dependencies:['u']})]);
 w.d.execute('decision.create',{id:'q',workflowId:'plan',taskId:'v',question:'Which?'});
 let ctx=w.context({taskId:'v'});assert.equal(await view('task').handle(ctx,{action:'taskReason',command:'task.cancel',taskId:'v'}),true);
 assert.equal(w.status('v'),'CANCELLED');assert.equal(w.d.get('decision','q').status,'WITHDRAWN');
 await assert.rejects(view('task').handle(ctx,{action:'taskReason',command:'task.cancel',taskId:'u'}),/queued or running/);
 // As left behind by earlier versions: cancelled, but still part of the approved scope.
 w.s.settle(w.run('u').id,'CANCELLED','Operator interruption');w.d.execute('task.cancel',{id:'u',reason:'no'});w.deliver('t');assert.equal(w.flow().status,'ACTIVE');
 const body=await view('plan').render(w.context({planId:'plan'}));assert.match(text(body),/Task u is cancelled but still required/);
 await view('plan').handle(w.context({planId:'plan'}),{action:'removeTask',taskId:'u'});assert.equal(w.flow().status,'COMPLETED');
 assert.doesNotMatch(await view('plan').render(w.context({planId:'plan'})),/cancelPlan/);

 const x=world();x.plan([define('t')]);x.d.execute('decision.create',{id:'q',workflowId:'plan',question:'Which?'});
 assert.match(await view('plan').render(x.context({planId:'plan'})),/cancelPlan/);
 x.s.settle(x.run('t').id,'CANCELLED','Workflow cancelled');
 await view('plan').handle(x.context({}),{action:'cancelPlan',planId:'plan'});assert.deepEqual(x.sent.at(-1),['workflow.cancel',{id:'plan',reason:'Because',stopRunning:true}]);
 assert.equal(x.flow().status,'CANCELLED');assert.ok(x.flow().cancelledAt);assert.equal(x.call('overview.get').decisions.length,0);
 assert.match(text(await view('decisions').render(x.context({}))),/No question is waiting/);
});

test('cancelling the authorized work of a request starts no new investigation by itself',()=>{
 const w=world();w.call('request.create',{id:'r',title:'R',description:'D'});
 w.call('request.authorize',{id:'r',proposal:{solution:'S',expectedOutcome:'O',tasks:[define('t')]}});
 w.d.execute('task.cancel',{id:'t',reason:'no',removeFromScope:true,ownerAuthorized:true});
 const requests=new WorkRequests(w.d,w.s);requests.advance();
 assert.equal(w.d.list('attempt',{workflowId:'r'}).length,0);assert.equal(w.call('request.get',{id:'r'}).investigationPending,false);
 w.call('request.discuss',{id:'r',content:'Look again'});assert.equal(w.d.list('attempt',{workflowId:'r'}).at(-1).kind,'investigation');
});

test('a run that ends without a result continues when what it waited for arrives, and only then',async()=>{
 const w=world();const [a]=w.plan([define('t')]);
 w.d.execute('decision.create',{id:'q',workflowId:'plan',taskId:'t',question:'Which?'});w.s.settle(a.id,'SUCCEEDED');
 assert.equal(w.s.schedule().length,0);w.d.execute('decision.answer',{id:'q',answer:'This'});
 const [b]=w.s.schedule();assert.equal(b.kind,'implementation');assert.equal(b.details.resumeAttemptId,a.id);
 w.s.issue(b,{category:'c',description:'Unclear'});w.s.settle(b.id,'SUCCEEDED');
 const [c]=w.s.schedule();assert.equal(c.kind,'coordination');w.s.resolveIssue(c,{id:w.s.issues()[0].id,resolution:'Do X'});w.s.settle(c.id,'SUCCEEDED');
 const [e]=w.s.schedule();assert.equal(w.s.intent(e).continuation.resolvedIssues[0].resolution,'Do X');
 // Nothing was asked this time: another run would only repeat it, so the owner decides.
 w.s.settle(e.id,'SUCCEEDED');assert.equal(w.s.schedule().length,0);assert.equal(w.wait('t').state,'BLOCKED');
 const page=view('task'),ctx=w.context({taskId:'t'});assert.match(text(await page.render(ctx)),/The last run ended without a result/);
 assert.match(await view('agents').render(w.context({attemptId:e.id})),/retryAttempt/);assert.doesNotMatch(await view('agents').render(w.context({attemptId:a.id})),/retryAttempt/);
 await page.handle(ctx,{action:'runAgain',attemptId:e.id});assert.equal(w.s.schedule().length+w.s.admit().length,1);
 assert.throws(()=>w.s.dispatch('scheduler.retryAttempt',{id:a.id,reason:'old'}),/Retry requires/);
 // Changing the definition of a submitted task sends it back to its agent.
 w.submit('t');assert.equal(w.status('t'),'IN_REVIEW');w.d.execute('task.edit',{id:'t',patch:{description:'New'},ownerAuthorized:true});assert.equal(w.s.schedule()[0]?.kind,'implementation');
});

test('the end of a run and its result are stored together',()=>{
 const w=world();const [a]=w.plan([define('t')]);w.s.report(a,'submit',{outcome:'x'});
 const release=w.s.reservations.release;w.s.reservations.release=()=>{throw Error('disk');};assert.throws(()=>w.s.settle(a.id,'SUCCEEDED'),/disk/);
 assert.equal(w.d.get('attempt',a.id).status,'RUNNING');w.s.reservations.release=release;w.s.settle(a.id,'SUCCEEDED');assert.equal(w.status('t'),'IN_REVIEW');
});

test('an assembled result that was sent back waits for a corrected subtask instead of being reviewed again',async()=>{
 const w=world();w.plan([define('p',{executionMode:'DECOMPOSED',scope:{writes:[]}}),define('c',{parentId:'p'}),define('k',{parentId:'p'})]);
 w.deliver('c');w.deliver('k');let [v]=w.s.schedule();assert.equal(v.taskId,'p');
 w.s.report(v,'check',{criterionId:'a',result:'FAIL',submissionId:w.d.get('task','p').submissionId,evidence:'Wrong total'});w.s.settle(v.id,'SUCCEEDED');
 for(let i=0;i<3;i++)assert.equal(w.s.schedule().length,0);
 assert.deepEqual(w.wait('p').state,'BLOCKED');assert.ok(w.codes('p').includes('SUBTASK_CORRECTION_REQUIRED'));
 const body=text(await view('task').render(w.context({taskId:'p'})));assert.match(body,/Failed criterion a/);assert.match(body,/Correct Task c/);
 await view('task').handle(w.context({}),{action:'taskReason',command:'task.reopen',taskId:'c',value:'Wrong total'});
 assert.equal(w.s.schedule()[0].taskId,'c');w.deliver('c');[v]=w.s.schedule();assert.equal(v.kind,'verification');assert.equal(v.taskId,'p');
 // A changed definition of the parent is a new question to the reviewer.
 w.s.settle(v.id,'CANCELLED','x');w.d.execute('task.edit',{id:'p',patch:{description:'New'},ownerAuthorized:true});assert.equal(w.s.schedule()[0]?.taskId,'p');
});

test('a plan approved phase by phase stays open until the owner approves or drops the rest',async()=>{
 const make=()=>{const w=world();w.plan([define('a',{phaseId:'one'}),define('b',{phaseId:'two'}),define('c',{phaseId:'two'})],{phases:[{id:'one',title:'One'},{id:'two',title:'Two'}],humanAcceptance:true},['a']);w.deliver('a');return w;};
 const w=make();assert.equal(w.flow().status,'ACTIVE');assert.ok(w.d.get('phase','one').completedAt);
 assert.throws(()=>w.d.execute('workflow.accept',{id:'plan'}),/not approved yet/);
 const body=text(await view('plan').render(w.context({planId:'plan'})));assert.match(body,/Everything approved so far is delivered/);assert.doesNotMatch(body,/Accept workflow/);
 w.call('plan.approve',{id:'plan',taskIds:['b']});assert.equal(w.s.schedule()[0].taskId,'b');w.deliver('b');
 await view('plan').handle(w.context({}),{action:'finishPlan',planId:'plan',count:1});assert.equal(w.status('c'),'CANCELLED');assert.equal(w.flow().status,'ACTIVE');
 assert.deepEqual(w.call('overview.get').acceptances.map(x=>x.kind),['workflow']);assert.equal(w.d.execute('workflow.accept',{id:'plan'}).status,'COMPLETED');
 const x=make();x.d.execute('task.cancel',{id:'b',reason:'n'});x.d.execute('task.cancel',{id:'c',reason:'n'});assert.throws(()=>x.call('plan.finish',{id:'plan',reason:'r'}),/already approved/);
});

test('a stopped delivery and a result that waits for the owner are named as such',async()=>{
 const blockers={},w=world(blockers);w.plan([define('t',{humanAcceptance:true})]);w.submit('t');
 assert.deepEqual(w.codes('t'),['OWNER_ACCEPTANCE']);const o=w.context({}).state.overview;assert.deepEqual(o.acceptances.map(a=>[a.kind,a.id]),[['task','t']]);
 for(const [name,html] of [['overview',await view('overview').render(w.context({}))],['plan',await view('plan').render(w.context({planId:'plan'}))],['menu',view('navigation').render({runtime:{state:'RUNNING'},overview:o})]]){assert.match(html,/ccept/,name);assert.doesNotMatch(html,/Waits for the review/,name);}
 w.d.execute('task.ownerAccept',{id:'t',submissionId:w.d.get('task','t').submissionId});assert.deepEqual(w.codes('t'),['DELIVERY_PENDING']);
 blockers.t=[{code:'DELIVERY_BLOCKED',detail:'Git push failed'}];assert.deepEqual(w.wait('t'),{id:'t',state:'BLOCKED',reasons:blockers.t});
 for(const html of [await view('overview').render(w.context({})),await view('task').render(w.context({taskId:'t'}))])assert.match(html,/Git push failed/);
 assert.match(await view('task').render(w.context({taskId:'t'})),/retryDelivery/);
 blockers.t=[{code:'DELIVERY_WAITING',detail:'x'}];assert.equal(w.wait('t').state,'WAITING');
});

test('a settings change touches only unfinished tasks',()=>{
 const w=world();w.plan([define('t'),define('u')]);w.deliver('t');w.submit('u');
 w.d.revalidateConfiguration(new Set(['t','u']),'New commit',true);
 assert.equal(w.status('t'),'COMPLETED');assert.equal(w.d.get('task','t').humanAcceptance,false);assert.equal(w.status('u'),'IN_PROGRESS');assert.equal(w.d.get('task','u').humanAcceptance,true);
 assert.deepEqual(w.s.schedule().map(a=>a.taskId),['u']);
});
