import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {Domain} from '../dist/domain/index.js';
import {Reports,intervalMeasure,unionIntervals} from '../dist/engine/report.js';

test('interval union separates three-way wall overlap from surplus effort',()=>{
 const intervals=[{start:0,end:10},{start:2,end:8},{start:4,end:6},{start:10,end:20}];
 assert.deepEqual(unionIntervals(intervals),[{start:0,end:20}]);
 assert.deepEqual(intervalMeasure(intervals),{sumMs:28,wallMs:20,overlapWallMs:6,overlapEffortMs:8,peak:3});
});
test('report retains actual elapsed, overlapping agents, conservative owner-exclusive wait, phase/task rows and observed external status',()=>{
 const db=new DatabaseSync(':memory:');const domain=new Domain(db);const base=Date.parse('2026-01-01T00:00:00Z');const iso=s=>new Date(base+s*1000).toISOString();
 const put=(type,id,createdAt,body)=>db.prepare('INSERT INTO domain_records VALUES (?,?,?)').run(type,id,JSON.stringify({id,createdAt:iso(createdAt),updatedAt:iso(createdAt),...body}));
 try{
  put('workflow','w',-10,{title:'Measured workflow',type:'PLAN',status:'COMPLETED',startedAt:iso(0),completedAt:iso(100)});
  put('phase','phase',-5,{workflowId:'w',title:'Phase',humanAcceptance:false,completedAt:iso(100)});
  for(const [id,finish] of [['a',100],['b',50]])put('task',id,-5,{workflowId:'w',phaseId:'phase',title:id,status:'COMPLETED',approved:true,startedAt:iso(0),completedAt:iso(finish),humanAcceptance:false});
  put('event','approved',-5,{workflowId:'w',name:'workflow.approved',taskIds:['a','b']});
  put('event','b-finished',50,{workflowId:'w',taskId:'b',name:'task.accepted'});
  put('event','a-finished',100,{workflowId:'w',taskId:'a',name:'task.accepted'});
  put('event','pause',80,{workflowId:'w',name:'workflow.paused'});put('event','resume',90,{workflowId:'w',name:'workflow.resume'});
  put('attempt','plan',-5,{workflowId:'w',profileId:'planning',kind:'planning',status:'SUCCEEDED',startedAt:iso(0),endedAt:iso(5)});
  put('attempt','a1',10,{workflowId:'w',taskId:'a',profileId:'dev',kind:'implementation',status:'CANCELLED',reason:'Owner decision wait',startedAt:iso(10),endedAt:iso(40)});
  put('attempt','b1',0,{workflowId:'w',taskId:'b',profileId:'dev2',kind:'implementation',status:'SUCCEEDED',startedAt:iso(0),endedAt:iso(50)});
  put('decision','d',30,{workflowId:'w',taskId:'a',status:'ANSWERED',answeredAt:iso(70),question:'Approve approach?'});
  const supervisor={get:id=>id==='a1'?{state:'EXITED',startedAt:iso(11),endedAt:iso(39),metadata:{profile:{name:'Backend',role:'development',model:'sonnet'}}}:undefined};
  const jobs={list:()=>[{id:'j',taskId:'a',provider:'provider',target:'target'}],events:()=>[{at:iso(75),body:{status:'SUBMITTED'}},{at:iso(85),body:{status:'RUNNING'}},{at:iso(95),body:{status:'SUCCEEDED'}}]};
  const reports=new Reports(domain,supervisor,jobs);const report=reports.get({workflowId:'w'},base+100000);const m=report.metrics;
  assert.equal(m.elapsedMs,100000);assert.equal(m.preStartQueueMs,5000);assert.equal(m.agentSumMs,85000);assert.equal(m.workerSumMs,80000);assert.equal(m.workerOverlapMs,30000);assert.equal(m.ownerWaitMs,40000);assert.equal(m.ownerOnlyWaitMs,20000);assert.equal(m.elapsedExcludingOwnerOnlyMs,80000);assert.equal(m.externalWaitMs,20000);assert.equal(m.externalSubmittedMs,10000);assert.equal(m.externalRunningMs,10000);assert.equal(m.pauseMs,10000);assert.equal(m.resourceCapacityWaitMs,null);
  assert.equal(report.attempts.find(a=>a.id==='a1').model,'sonnet');assert.equal(report.attempts.find(a=>a.id==='a1').process.elapsedMs,28000);assert.equal(report.attempts.find(a=>a.id==='b1').model,undefined);
  assert.equal(report.rows.find(t=>t.taskId==='b').metrics.elapsedMs,50000);
  assert.equal(reports.get({workflowId:'w',phaseId:'phase'},base+100000).metrics.agentSumMs,80000);
  assert.equal(reports.get({workflowId:'w',taskId:'a'},base+100000).metrics.ownerOnlyWaitMs,30000);
  const window=reports.get({workflowId:'w',from:iso(25),to:iso(75)},base+100000);
  assert.equal(window.metrics.elapsedMs,50000);assert.equal(window.metrics.workerSumMs,40000);assert.equal(window.metrics.workerOverlapMs,15000);assert.equal(window.metrics.ownerOnlyWaitMs,20000);assert.equal(window.metrics.preStartQueueMs,0);assert.equal(window.attempts.length,2);assert.equal(window.attempts.find(a=>a.id==='a1').elapsedMs,15000);
  assert.throws(()=>reports.get({workflowId:'w',from:iso(90),to:iso(30)},base+100000),/timestamps/);
 }finally{db.close();}
});


test('ready owner acceptance wait begins before delivery for a captured reviewed candidate',()=>{
 const db=new DatabaseSync(':memory:'),domain=new Domain(db);const base=Date.parse('2026-01-01T00:00:00Z');const iso=s=>new Date(base+s*1000).toISOString();
 const put=(type,id,seconds,body)=>db.prepare('INSERT INTO domain_records VALUES (?,?,?)').run(type,id,JSON.stringify({id,createdAt:iso(seconds),updatedAt:iso(seconds),...body}));
 try{
  put('workflow','w',0,{title:'Review',type:'REQUEST',status:'ACTIVE',startedAt:iso(0)});
  put('task','t',0,{workflowId:'w',title:'Change',status:'IN_REVIEW',approved:true,startedAt:iso(0),humanAcceptance:true,requiresReview:true,requiredDelivery:true,scope:{writes:[{repoId:'repo',path:'a'}]},acceptanceCriteria:[{id:'c',description:'Criteria'}]});
  put('submission','s',5,{workflowId:'w',taskId:'t',candidateDigest:'captured',updatedAt:iso(10)});
  put('check','c',20,{taskId:'t',submissionId:'s',criterionId:'c',result:'PASS'});
  put('review','r',30,{taskId:'t',submissionId:'s',result:'PASS'});
  put('event','owner',80,{workflowId:'w',taskId:'t',submissionId:'s',name:'task.ownerAccepted'});
  const report=new Reports(domain).get({workflowId:'w'},base+100000);
  assert.equal(report.metrics.ownerWaitMs,50000);assert.equal(report.metrics.ownerOnlyWaitMs,50000);
  assert.equal(domain.list('delivery').length,0);
 }finally{db.close();}
});
