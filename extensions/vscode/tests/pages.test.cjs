const {test}=require('node:test');
const assert=require('node:assert/strict');
const page=name=>require('../src/views/'+name+'.cjs');
const context=(data,state={},answer=true)=>{const sent=[];return {sent,state,vscode:{window:{showWarningMessage:async(text,o,label)=>answer?label:undefined}},command:async(cmd,input)=>{sent.push([cmd,input]);const v=data[cmd];return typeof v==='function'?v(input):v===undefined?[]:v;}};};
const at=s=>new Date(Date.UTC(2026,0,1,0,0,s)).toISOString();
const project={name:'P',repositories:[{id:'app',kind:'project'}],profiles:[{id:'dev',name:'Development',role:'development',enabled:true}],execution:{capacity:3}};

const request=(o={},w={})=>{const workflow={id:'w',type:'REQUEST',title:'Bug <1>',description:'Broken',status:'ACTIVE',startedAt:at(0),...w};return {'request.list':[workflow],'project.get':project,'workflow.list':[workflow],'request.get':{workflow,conversation:[{id:'c',role:'OWNER',content:'Why?',createdAt:at(1),evidence:{kind:'direction',rejectedAlternatives:['Rewrite']}}],reports:[{id:'r',action:'report_progress',content:{message:'Found it',evidence:{n:1}},createdAt:at(2)}],proposals:[],attempts:[],tasks:[],submissions:[],decisions:[],...o}};};
const proposal={id:'p',authorizable:true,createdAt:at(3),content:{proposal:{solution:'Fix <it>',expectedOutcome:'Works',risks:['Slower'],constraints:['Keep names'],rejectedAlternatives:['Rewrite'],tasks:[{title:'T',scope:{writes:[{repoId:'app',path:'src/a.js'}],resources:[]},hostWorkAuthorized:true}]}}};

test('a proposal names its files, risks and permissions before it can be authorized',async()=>{
 const ctx=context(request({proposals:[{...proposal,id:'old',authorizable:false},proposal]})),body=await page('requests').render(ctx);
 for(const text of ['Solution proposed','Fix &lt;it&gt;','src/a.js','Slower','Keep names','outside the container','Ruled out: Rewrite','Found it','1 earlier proposal','Investigate further','Close with findings only','You already know the correction'])assert.ok(body.includes(text),text);
 assert.equal(body.match(/Authorize this solution/g).length,1);
 ctx.sent.length=0;await page('requests').handle(ctx,{action:'authorizeRequest',proposalId:'p'});assert.deepEqual(ctx.sent,[['request.authorize',{id:'w',proposalId:'p'}]]);
 const no=context({}, {requestId:'w'},false);assert.equal(await page('requests').handle(no,{action:'authorizeRequest',proposalId:'p'}),false);assert.equal(no.sent.length,0);
});
test('a request: running investigation, blocker, other workflow, authorized and first use',async()=>{
 const render=async(o,w,extra)=>page('requests').render(context({...request(o,w),...extra}));
 const live=await render({attempts:[{id:'a',kind:'investigation',profileId:'dev',status:'RUNNING',startedAt:at(1)}]});
 assert.match(live,/An agent is investigating/);assert.match(live,/Available when the current investigation ends/);assert.doesNotMatch(live,/request\.investigate/);
 const blocked=await render({investigationBlocker:'Error: No profile'},{status:'PAUSED'},{'workflow.list':[{id:'x',type:'PLAN',title:'Other plan',status:'ACTIVE'}]});
 assert.match(blocked,/<p>No profile/);assert.match(blocked,/Other plan/);assert.match(blocked,/request\.start[^>]* disabled>/);
 const done=await render({tasks:[{id:'t',title:'T',approved:true,status:'COMPLETED',startedAt:at(5),completedAt:at(9)}],proposals:[{...proposal,authorizable:false}],conversation:[{id:'c',role:'OWNER',content:'Go',createdAt:at(4),evidence:{kind:'authorization',proposalId:'p'}}]},{humanAcceptance:true});
 assert.match(done,/Authorized solution/);assert.match(done,/workflow\.accept/);assert.doesNotMatch(done,/Other ways to finish/);
 assert.match(await page('requests').render(context({})),/createRequest/);
});

test('runs: slots, counts, one opened run with its log and the actions its state allows',async()=>{
 const run=(id,status,kind='implementation',o={})=>({id,taskId:'t',workflowId:'w',profileId:'dev',status,kind,createdAt:at(0),startedAt:status==='QUEUED'?undefined:at(1),...o});
 const data={'attempt.list':[run('1','RUNNING'),run('2','RUNNING','planning',{taskId:undefined}),run('3','FAILED'),run('4','QUEUED')],'session.list':[{attemptId:'1',metadata:{profile:{name:'Dev then',model:'m1'}}}],'project.get':project,'task.list':[{id:'t',title:'Task <t>'}],'workflow.list':[{id:'w',title:'Flow'}],
  'scheduler.status':{attempts:[{id:'4',reasons:[{code:'CAPACITY'}]}],issues:[{id:'i',status:'BLOCKED',taskId:'t',description:'Which one?',reason:'No answer'}]},'session.logs':[{seq:7,at:at(3),stream:'stderr',line:'<warn>'}],'scheduler.reports':[{content:{message:'Half way'}}]};
 const show=id=>page('agents').render(context(data,{attemptId:id})),body=await show('1');
 assert.match(body,/1 of 3 worker slots in use, 1 planning or coordinating/);assert.equal(body.match(/>Free slot</g).length,2);assert.match(body,/uses no slot/);
 for(const text of ['Dev then','m1','Task &lt;t&gt;','&lt;warn&gt;','Half way','Waits for a free worker slot','Which one?','retryIssue','interruptAttempt','copyDiagnostics','Queued 1'])assert.ok(body.includes(text),text);
 assert.doesNotMatch(body,/retryAttempt|cancelQueued/);assert.match(await show('3'),/retryAttempt/);assert.match(await show('4'),/cancelQueued/);assert.doesNotMatch(await show(''),/session\.stop|data-follow/);
});

test('a report shows every measure, draws the timeline to scale and keeps the chosen period',async()=>{
 const metrics={elapsedMs:134000,agentSumMs:3723000,ownerWaitMs:null,pauseMs:0,ownerOnlyWaitMs:1,elapsedExcludingOwnerOnlyMs:1,preStartQueueMs:1,externalWaitMs:1,workerSumMs:1,workerWallMs:1,workerOverlapMs:1,workerPeak:2,failedAttempts:1,retryAttempts:4};
 const report={scope:{title:'Flow',status:'ACTIVE',startedAt:at(0)},window:{to:at(100)},metrics,rows:[{taskId:'t',title:'T',metrics}],attempts:[{id:'a',taskId:'t',kind:'planning',profileId:'dev',status:'SUCCEEDED',elapsedMs:5000,queueMs:3}],limitations:['Lower bound'],timeline:[{start:at(0),end:at(50),kind:'implementation',taskId:'t'},{start:at(50),end:at(100),kind:'owner-decision',taskId:'t'},{start:at(0),end:at(100),kind:'pause'}]};
 const data={'workflow.list':[{id:'v',title:'Old',status:'COMPLETED'},{id:'w',title:'Flow',status:'ACTIVE'}],'task.list':[{id:'t',title:'T'}],'report.get':report,'report.compare':{note:'Not equal',reports:[report,report]}};
 const ctx=context(data),body=await page('reports').render(ctx);
 for(const text of ['2m 14s','1h 2m','Not recorded','Lower bound','Repeated runs','Every run (1)','Whole workflow'])assert.ok(body.includes(text),text);
 assert.match(body,/class="fill-wait"[^>]* x="50%"[^>]* width="50%"/);assert.doesNotMatch(body,/style=|Comparison/);
 const {handle}=page('reports'),send=(from,to)=>handle(ctx,{action:'reportWindow',values:{from,to}});
 await send('2026-01-01T10:00:00','');assert.equal(ctx.state.reportFrom,new Date('2026-01-01T10:00:00').toISOString());
 await assert.rejects(send('2026-01-02T10:00:00','2026-01-01T10:00:00'),/before/);
 ctx.state.compareId='v';ctx.sent.length=0;const again=await page('reports').render(ctx);
 assert.match(again,/Comparison/);assert.match(again,/value="2026-01-01T10:00:00"/);assert.equal(ctx.sent.find(x=>x[0]==='report.get')[1].from,ctx.state.reportFrom);
});
