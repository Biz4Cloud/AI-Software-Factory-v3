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

test('a recorded session reads as text; long, unknown and internal records never break it',()=>{
 const {readable}=require('../src/ui/log.cjs');
 const say=content=>JSON.stringify({type:'assistant',message:{content}}),got=content=>JSON.stringify({type:'user',message:{content}});
 const lines=['plain',say([{type:'text',text:'I start'},{type:'thinking',thinking:'secret'}]),say([{type:'tool_use',id:'1',name:'Bash',input:{command:'npm test'}}]),got([{type:'tool_result',tool_use_id:'1',content:'pass 3'}]),say([{type:'tool_use',id:'2',name:'Read',input:{file_path:'/workspace/main/src/a.js'}}]),got([{type:'tool_result',tool_use_id:'2',content:'file text'}]),got([{type:'tool_result',tool_use_id:'9',is_error:true,content:[{type:'text',text:'No such file'}]}]),say([{type:'tool_use',id:'3',name:'mcp__factory-task__submit_review',input:{result:'PASS'}}]),JSON.stringify({type:'system',subtype:'init'}),'{"type":"user","mess','{"n":1}','null',JSON.stringify({type:'result',subtype:'success'})];
 assert.deepEqual(readable(lines.map((line,seq)=>({seq,at:at(seq),stream:'stdout',line}))).map(x=>x.text),['plain','I start','$ npm test','pass 3','Read src/a.js','No such file','Submitted the review: PASS','{"n":1}','null','Finished']);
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

const config={name:'P',repositories:[{id:'app',path:'D:/app',kind:'project',baseline:'abc',git:{branch:'main',remote:'',autoPush:false}}],services:[{id:'db',name:'Data <b>',environment:'development',endpoint:'mysql://localhost',credentials:[{configKey:'DB_PASSWORD',mechanism:'environment',reference:'MY_DB'}]}],
 profiles:[{id:'dev',templateId:'development',role:'development',name:'Development',enabled:true,description:'Builds',model:'sonnet',executionContext:'container',responsibilities:['One','Two'],systemPrompt:'You <are>',skills:['builtin:task-protocol','own/skill'],toolPreferences:['tool'],limits:{deadlineMs:90000,maxRetries:2}}],
 execution:{environment:'development',workerImage:'image:1',capacity:3,deadlineMs:3600000,maxRetries:2},language:{documentation:'English',communication:'Turkish'},policy:{requireOwnerAcceptance:false,allowHostWork:true}};
const settingsData={'project.get':()=>structuredClone(config),'project.templates':[{id:'development',name:'Development',skills:['builtin:task-protocol','builtin:project-delivery']}],'task.list':[{id:'t',title:'Task t',status:'PENDING'}]};

test('settings: every tab shows its values, what is missing, and never a secret value',async()=>{
 const show=(tab,state={},data={})=>page('settings').render(context({...settingsData,...data},{settingsTab:tab,...state}));
 const project=await show('Project',{},{'project.validate':[{subject:'app',code:'BASELINE_REQUIRED',message:'Provide an approved source baseline'},{code:'WORKER_IMAGE_REQUIRED',message:'Configure a prepared worker image'}]});
 for(const text of ['2 things to fix','app: Provide an approved source baseline','Open Execution','D:/app','saveRepository','removeRepository','pushTriggersProduction','Add a repository','Not available','moveRepository','saveProjectName'])assert.ok(project.includes(text),text);
 const services=await show('Services',{serviceDiagnostics:[{serviceId:'db',configKey:'DB_PASSWORD',mechanism:'environment',reference:'MY_DB',available:false,reason:'Not set'}],serviceConnectivity:{db:{status:'PASS'}}});
 for(const text of ['Data &lt;b&gt;','DB_PASSWORD','Not set','Reachable','checkConnectivity','removeService','saveCredential','removeCredential','checkCredentials'])assert.ok(services.includes(text),text);
 const profiles=await show('Agent profiles');
 for(const text of ['value="1.5"','You &lt;are&gt;','own/skill','One\nTwo','createProfile','resetPrompt','previewProfile','Task: Task t'])assert.ok(profiles.includes(text),text);
 assert.match(profiles,/value="builtin:task-protocol" checked/);assert.doesNotMatch(profiles,/value="builtin:project-delivery" checked/);
 const execution=await show('Execution');for(const text of ['image:1','value="60"','Always on','Turkish','name="allowHostWork" checked'])assert.ok(execution.includes(text),text);
 for(const html of [project,services,profiles,execution])assert.doesNotMatch(html,/ style=/);
});
test('settings are saved in engine units and invalid numbers are refused',async()=>{
 const {handle}=page('settings'),ctx=context(settingsData),last=()=>ctx.sent.at(-1);
 const run={environment:'development',workerImage:'image:1',capacity:'4',deadline:'1.5',maxRetries:'0'};
 await handle(ctx,{action:'saveExecution',values:run});assert.deepEqual(last(),['project.configure',{execution:{environment:'development',workerImage:'image:1',capacity:4,deadlineMs:90000,maxRetries:0}}]);
 await assert.rejects(handle(ctx,{action:'saveExecution',values:{...run,deadline:'0'}}),/minutes/);await assert.rejects(handle(ctx,{action:'saveExecution',values:{...run,capacity:'x'}}),/whole number/);
 await handle(ctx,{action:'saveProfile',id:'dev',values:{name:'D',model:'m',systemPrompt:'S',executionContext:'container',description:'',responsibilities:'One\n\nTwo',builtinSkills:['builtin:task-protocol'],projectSkills:'own/skill',toolPreferences:'',deadline:'2',maxRetries:'1',enabled:true}});
 assert.deepEqual(last()[1].patch.limits,{deadlineMs:120000,maxRetries:1});assert.deepEqual(last()[1].patch.skills,['builtin:task-protocol','own/skill']);assert.deepEqual(last()[1].patch.responsibilities,['One','Two']);
 await handle(ctx,{action:'saveRepository',id:'app',values:{id:'app',path:'D:/app',kind:'reference',baseline:'abc',autoPush:true}});assert.equal(last()[1].repositories.length,1);assert.equal(last()[1].repositories[0].git.autoPush,false);
 await handle(ctx,{action:'saveCredential',serviceId:'db',key:'DB_PASSWORD',values:{mechanism:'environment',reference:'NEW',configKey:'DB_PASSWORD'}});assert.deepEqual(last()[1].services[0].credentials,[{mechanism:'environment',reference:'NEW',configKey:'DB_PASSWORD'}]);
 const no=context(settingsData,{},false);await handle(no,{action:'removeRepository',id:'app'});assert.ok(!no.sent.some(x=>x[0]==='project.configure'),'nothing is removed without a yes');
});
test('a new model name is checked with Claude before it is saved, and a profile is deleted only after a yes',async()=>{
 const {render,handle}=page('settings'),values={name:'D',systemPrompt:'S',executionContext:'container',deadline:'2',maxRetries:'1',enabled:true};
 const make=(status,answer)=>context({...settingsData,'session.checkModel':({model})=>({model,status,resolved:'full-'+model,detail:'Usage limit'})},{settingsTab:'Agent profiles',profileId:'dev'},answer),did=(ctx,name)=>ctx.sent.filter(x=>x[0]===name).length;
 const save=(ctx,model)=>handle(ctx,{action:'saveProfile',id:'dev',values:{...values,model}});
 const same=make('available');await save(same,'sonnet');assert.equal(did(same,'session.checkModel'),0);assert.equal(did(same,'project.saveProfile'),1);
 const typo=make('unavailable',false);assert.equal(await save(typo,'sonet'),false);assert.equal(did(typo,'project.saveProfile'),0);
 const anyway=make('unavailable');await save(anyway,'sonet');assert.equal(did(anyway,'project.saveProfile'),1);
 const offline=make('unknown',false);await save(offline,'opus');assert.equal(did(offline,'project.saveProfile'),1,'a check without an answer does not block');
 const ctx=make('available');assert.match(await render(ctx),/Not checked yet/);await handle(ctx,{action:'checkModel',model:'sonnet'});assert.match(await render(ctx),/uses full-sonnet/);
 assert.match(await render(ctx),/<input list="models" name="model"/);
 const no=make('available',false);assert.equal(await handle(no,{action:'deleteProfile',id:'dev'}),false);assert.equal(did(no,'project.deleteProfile'),0);
 let asked='';ctx.vscode.window.showWarningMessage=async(text,o,label)=>{asked=text;return label;};
 await handle(ctx,{action:'deleteProfile',id:'dev'});assert.deepEqual(ctx.sent.at(-1),['project.deleteProfile',{id:'dev'}]);assert.match(asked,/No other enabled profile/);assert.equal(ctx.state.profileId,undefined);
});
test('a change that affects tasks is applied only after its exact list was shown and a reason given',async()=>{
 const {render,handle}=page('settings');let affected='t',paused=true;
 const configure=input=>{if(!input.revalidation)throw Error('Settle affected work and revalidate prerequisites, evidence');if(input.revalidation.taskIds.join()!==affected)throw Error('Confirm affected task IDs: '+affected);if(!paused)throw Error('Pause affected workflow');};
 const ctx=context({...settingsData,'project.configure':configure,'workflow.list':[{id:'w',title:'Flow',status:'ACTIVE'}]},{settingsTab:'Execution'});ctx.refresh=async()=>{};
 const save={action:'saveExecution',values:{environment:'development',workerImage:'image:2',capacity:'3',deadline:'60',maxRetries:'2'}};
 await handle(ctx,save);let body=await render(ctx);
 assert.match(body,/This change affects 1 task</);assert.match(body,/Task t/);assert.match(body,/image:1.*image:2/);assert.doesNotMatch(body,/saveExecution/);
 await assert.rejects(handle(ctx,{action:'applyMaterial',values:{reason:' '}}),/required/);
 affected='t, u';await assert.rejects(handle(ctx,{action:'applyMaterial',values:{reason:'New tools'}}),/affected tasks have changed/);assert.deepEqual(ctx.state.pendingTasks,['t','u']);
 affected='t';ctx.state.pendingTasks=['t'];paused=false;await assert.rejects(handle(ctx,{action:'applyMaterial',values:{reason:'New tools'}}),/Pause/);
 body=await render(ctx);assert.match(body,/Pause Flow/);assert.match(body,/retryMaterial/);
 paused=true;await handle(ctx,{action:'retryMaterial'});await handle(ctx,{action:'applyMaterial',values:{reason:'New tools'}});
 assert.equal(ctx.state.pendingMaterial,undefined);assert.equal(ctx.sent.at(-1)[1].revalidation.reason,'New tools');assert.match(await render(ctx),/saveExecution/);
});

test('repositories: add by folder, approve a commit, follow the branch, refuse what the engine cannot use',async t=>{
 const {mkdtempSync,rmSync,writeFileSync,mkdirSync}=require('node:fs'),{join}=require('node:path'),{tmpdir}=require('node:os'),{execFileSync}=require('node:child_process');
 const dir=mkdtempSync(join(tmpdir(),'factory-ui-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const root=join(dir,'My shop'),git=(...a)=>execFileSync('git',['-c','user.name=t','-c','user.email=t@example.invalid','-c','commit.gpgsign=false',...a],{cwd:root,encoding:'utf8',stdio:['ignore','pipe','ignore']}).trim();
 mkdirSync(join(root,'src'),{recursive:true});git('init','-q','-b','main');git('commit','-q','--allow-empty','-m','First');const first=git('rev-parse','HEAD');
 const saved={...structuredClone(config),repositories:[]};let picked=join(root,'src'),delivered=[],problems=[];
 const ctx=context({'project.get':()=>structuredClone(saved),'project.configure':p=>void Object.assign(saved,p),'delivery.list':()=>delivered,'project.validate':()=>problems},{settingsTab:'Project'});
 ctx.vscode.window.showOpenDialog=async()=>picked&&[{fsPath:picked}];
 const {render,handle}=page('settings'),show=()=>render(ctx);
 assert.match(await show(),/No repository is connected yet/);
 await handle(ctx,{action:'pickRepository'});const n=ctx.state.newRepository;
 assert.equal(n.id,'My-shop');assert.equal(n.baseline,first);assert.equal(n.git.branch,'main');assert.match(await show(),/data-key="new repository"/);
 const values={id:'shop',path:n.path,kind:'project',baseline:first.slice(0,8),branch:'main'};
 await assert.rejects(handle(ctx,{action:'saveRepository',id:'',values:{...values,baseline:'deadbeef'}}),/not in this repository/);
 await handle(ctx,{action:'saveRepository',id:'',values});
 assert.equal(saved.repositories[0].baseline,first,'the full commit number is stored');assert.equal(ctx.state.newRepository,undefined);assert.match(await show(),/Ready for work/);
 await assert.rejects(handle(ctx,{action:'saveRepository',id:'',values}),/already called/);
 git('commit','-q','--allow-empty','-m','By <hand>');const second=git('rev-parse','HEAD');writeFileSync(join(root,'x.txt'),'x');
 let body=await show();assert.match(body,/Needs your approval/);assert.match(body,/By &lt;hand&gt;/);assert.match(body,/1 file</);
 delivered=[{details:{repositories:[{commit:second,status:'COMMITTED'}]}}];assert.match(await show(),/Ready for work.*made by Factory/);delivered=[];
 await handle(ctx,{action:'approveCommit',id:'shop',commit:second});assert.equal(saved.repositories[0].baseline,second);
 problems=[{code:'GIT_TARGET_REQUIRED',message:'Configure the approved remote',subject:'shop'}];body=await show();assert.match(body,/Needs a correction/);assert.match(body,/Configure the approved remote/);assert.doesNotMatch(body,/Ready for work/);problems=[];
 git('checkout','-q','-b','next');body=await show();assert.match(body,/Wrong branch/);await handle(ctx,{action:'useBranch',id:'shop',branch:'next'});assert.equal(saved.repositories[0].git.branch,'next');assert.match(await show(),/Ready for work/);
 picked=dir;await assert.rejects(handle(ctx,{action:'moveRepository',id:'shop'}),/not a Git repository/);picked=undefined;assert.equal(await handle(ctx,{action:'pickRepository'}),false);
 await handle(ctx,{action:'removeRepository',id:'shop'});assert.deepEqual(saved.repositories,[]);
});

test('cancelled work shows the time until it was cancelled and does not keep counting',async()=>{
 const w={id:'w',type:'PLAN',title:'Stock',status:'CANCELLED',startedAt:at(0),updatedAt:at(89)},t={id:'t',workflowId:'w',title:'T',status:'CANCELLED',approved:true,startedAt:at(10),updatedAt:at(40),primaryAgent:'dev',contributingAgents:[],dependencies:[],scope:{writes:[],resources:[]}};
 const show=async(o={})=>{const flow={...w,...o};return page('plan').render(context({'plan.list':[flow],'workflow.list':[flow],'plan.progress':{workflow:flow,phases:[],tasks:[t],planningAttempts:[],proposals:[],eligibility:[],decisions:[]},'project.get':project,'project.profiles':project.profiles,'scheduler.status':{tasks:[],attempts:[]}},{planId:'w'}));};
 const body=await show();assert.match(body,/cancelled after 1m 29s/);assert.match(body,/0m 30s/);assert.doesNotMatch(body,/running for|0 of 0/);
 assert.match(await show({status:'PAUSED'}),/paused, started .* ago/);
 assert.match(await page('requests').render(context(request({},{status:'CANCELLED',updatedAt:at(65)}),{requestId:'w'})),/1m 5s/);
});

test('a task page offers what its stop allows: files outside the scope, no reviewer, an uncertain external job',async()=>{
 const task={id:'t',workflowId:'w',title:'T',approved:true,status:'IN_REVIEW',submissionId:'s',scope:{writes:[]},acceptanceCriteria:[],contributingAgents:[]};
 const data=(reasons,jobs=[])=>({'task.get':task,'workflow.get':{id:'w',type:'PLAN',title:'W',status:'ACTIVE'},'scheduler.status':{tasks:[{id:'t',state:'BLOCKED',reasons}]},'delivery.changes':{available:false},'external.list':jobs});
 const show=async(...a)=>page('task').render(context(data(...a),{taskId:'t'}));
 let body=await show([{code:'UNEXPECTED_CHANGES',detail:'Files: app:x.txt'}]);for(const x of ['app:x.txt','keepFiles','retryDelivery'])assert.ok(body.includes(x),x);
 body=await show([{code:'NO_INDEPENDENT_REVIEWER'}]);assert.match(body,/Nobody can review this result/);assert.doesNotMatch(body,/external/i);
 const job=o=>({id:'j',provider:'ci',target:'build',status:'UNKNOWN',reason:'Lost',...o});
 body=await show([{code:'EXTERNAL_UNKNOWN',detail:'x'}],[job()]);assert.match(body,/attachReference/);assert.doesNotMatch(body,/retryObservation/);
 body=await show([{code:'EXTERNAL_UNKNOWN',detail:'x'}],[job({operationRef:'run-7'})]);assert.match(body,/retryObservation/);assert.match(body,/run-7/);
 const ctx=context({});ctx.vscode.window.showInputBox=async()=>'Checked';await page('task').handle(ctx,{action:'retryObservation',id:'j'});await page('task').handle(ctx,{action:'attachReference',id:'j',values:{operationRef:' run-7 '}});await page('task').handle(ctx,{action:'keepFiles',taskId:'t'});
 assert.deepEqual(ctx.sent,[['external.retryObservation',{id:'j',reason:'Checked'}],['external.attachReference',{id:'j',operationRef:'run-7'}],['delivery.keepUnexpected',{taskId:'t',reason:'Checked'}]]);
 await assert.rejects(page('task').handle(ctx,{action:'attachReference',id:'j',values:{operationRef:' '}}),/reference/);
});
test('settled questions disappear, planning that waits is not called running, and a policy change is named',async()=>{
 const issue=(id,o={})=>({id,description:'Question '+id,status:'PENDING',workflowId:'w',taskId:'t',...o});
 const body=await page('agents').render(context({'project.get':project,'task.list':[{id:'t',title:'T',status:'IN_PROGRESS'},{id:'x',title:'X',status:'CANCELLED'}],'workflow.list':[{id:'w',title:'W',status:'ACTIVE'},{id:'o',title:'O',status:'COMPLETED'}],'scheduler.status':{attempts:[],issues:[issue('one'),issue('two',{status:'RESOLVED'}),issue('three',{taskId:'x'}),issue('four',{workflowId:'o',taskId:undefined}),issue('five',{status:'BLOCKED',retryable:false})]}}));
 assert.deepEqual([...new Set(body.match(/Question \w+/g))],['Question one','Question five']);assert.match(body,/resolveIssue/);assert.doesNotMatch(body,/retryIssue/);
 const plan={workflow:{id:'w',title:'W',status:'DRAFT'},phases:[],tasks:[],proposals:[],decisions:[],eligibility:[],planningAttempts:[{id:'a',profileId:'planning',status:'QUEUED'}]};
 const waits=await page('plan').render(context({'plan.list':[plan.workflow],'plan.progress':plan,'scheduler.status':{attempts:[{id:'a',reasons:[{code:'CLAUDE_NOT_AVAILABLE'}]}]}}));
 assert.match(waits,/Planning waits to start/);assert.match(waits,/Claude Code is not ready/);assert.doesNotMatch(waits,/Planning is running/);
 const config={...settingsData['project.get'],policy:{independentReview:true,requireOwnerAcceptance:false,allowHostWork:true}};
 const changed=await page('settings').render(context({...settingsData,'project.get':config},{pendingMaterial:{policy:{independentReview:true,requireOwnerAcceptance:true,allowHostWork:true}},pendingTasks:['t']}));
 assert.match(changed,/You accept every task yourself: no to yes/);assert.doesNotMatch(changed,/Work outside the container:/);
});

test('external systems are set up, tried and removed in Settings',async()=>{
 const observer={provider:'ci',executable:'node',args:['status.mjs','{operationRef}'],cwd:'D:/app',timeoutMs:5000,intervalMs:30000,maxChecks:9},data={...settingsData,'external.observers':[observer],'external.testObserver':{ok:false,reason:'Exit <3>'}};
 const ctx=context(data,{settingsTab:'Services'}),{render,handle}=page('settings');let body=await render(ctx);
 for(const x of ['status.mjs\n{operationRef}','every 30 s','Not tried','Add a system','testObserver','removeObserver'])assert.ok(body.includes(x),x);
 const values={provider:'ci',executable:' gh ',args:'run\r\n\r\n{operationRef}',cwd:'D:/app',interval:'60',timeout:'5',maxChecks:'10'};
 await assert.rejects(handle(ctx,{action:'saveObserver',values}),/already set up/);
 await handle(ctx,{action:'saveObserver',provider:'ci',values});assert.deepEqual(ctx.sent.at(-1),['external.configureObserver',{provider:'ci',executable:'gh',args:['run','{operationRef}'],cwd:'D:/app',intervalMs:60000,timeoutMs:5000,maxChecks:10}]);
 await handle(ctx,{action:'testObserver',provider:'ci',values:{operationRef:'7',target:' '}});assert.deepEqual(ctx.sent.at(-1)[1],{provider:'ci',operationRef:'7'});assert.match(await render(ctx),/Exit &lt;3&gt;/);
 await handle(ctx,{action:'removeObserver',provider:'ci'});assert.deepEqual(ctx.sent.at(-1),['external.removeObserver',{provider:'ci'}]);
 assert.equal(await handle(context(data,{},false),{action:'removeObserver',provider:'ci'}),false);
});
test('a production release is allowed once, only after a yes, and only for approved open work',async()=>{
 const make=(o={},allowed=[],systems=[{provider:'ci'}])=>({'task.get':{id:'t',workflowId:'w',title:'T',approved:true,status:'IN_PROGRESS',executionMode:'DIRECT',scope:{writes:[]},acceptanceCriteria:[],contributingAgents:[],...o},'workflow.get':{id:'w',type:'PLAN',title:'W',status:'ACTIVE'},'scheduler.status':{tasks:[]},'external.authorizations':allowed,'external.observers':systems,'external.list':[{id:'j',provider:'ci',target:'shop',status:'SUCCEEDED'}]});
 const show=(...a)=>page('task').render(context(make(...a),{taskId:'t',taskTabs:{t:'Activity'}}));
 assert.match(await show(),/allowRelease/);assert.match(await show({},[],[]),/first set up the system/);
 for(const o of [{approved:false},{status:'COMPLETED'},{executionMode:'DECOMPOSED'}])assert.doesNotMatch(await show(o),/allowRelease|Production release/);
 const body=await show({},[{id:'p1',provider:'ci',target:'shop',reason:'R1',jobId:'j'},{id:'p2',provider:'ci',target:'web',reason:'R2'}]);assert.equal(body.match(/revokeRelease/g).length,1);assert.match(body,/Not used yet/);
 const message={action:'allowRelease',taskId:'t',workflowId:'w',values:{provider:'ci',target:' shop ',reason:'Now'}},no=context({}, {},false),yes=context({});
 assert.equal(await page('task').handle(no,message),false);assert.equal(no.sent.length,0);await assert.rejects(page('task').handle(yes,{...message,values:{provider:'ci',target:' ',reason:'x'}}),/exact target/);
 await page('task').handle(yes,message);assert.deepEqual(yes.sent,[['external.authorizeProduction',{workflowId:'w',taskId:'t',provider:'ci',target:'shop',reason:'Now'}]]);
});
