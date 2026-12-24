import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { Store } from './store.js';
import { clearEndpoint, portFor, publishEndpoint, type Endpoint } from './home.js';
import { Domain, type Workflow, type Attempt, type Task, type Submission, type Check, type Review, type Delivery } from '../domain/index.js';
import { ProjectConfigStore } from '../project/config.js';
import { Scheduler } from './scheduler.js';
import { TaskMcp } from '../mcp/task.js';
import { ProcessSupervisor, type ProcessResult } from '../runtime/process.js';
import { ClaudeHostRunner } from '../agents/session.js';
import { WorkRequests } from '../workflows/request.js';
import { PlanWorkflow } from '../workflows/plan.js';
import { Reports } from './report.js';
import { ExternalIntegration } from './external.js';
import { overview, type SessionActivity } from './overview.js';
import { GitDelivery, unexpectedPrefix } from '../delivery/git.js';
import { DockerWorkerRunner, assistanceYields } from '../runtime/docker.js';
import { VERSION, type RuntimeStatus } from '../contracts/runtime.js';

export interface Engine {
  address: Endpoint;
  stop(): Promise<void>;
}
/** A list names each run; what the agent was given can be long and is read for one run with `session.get`. */
const brief = <T extends {metadata?:unknown}>(r: T) => {
  const p=(r.metadata as {profile?:{id?:string;name?:string;model?:string;role?:string}}|undefined)?.profile;
  return {...r,metadata:p?{profile:{id:p.id,name:p.name,model:p.model,role:p.role}}:undefined};
};
const json = (res: ServerResponse, status: number, body: unknown) => {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
};
function authenticated(raw: string | undefined, token: string): boolean {
  const a = Buffer.from(raw ?? '');
  const b = Buffer.from('Bearer ' + token);
  return a.length === b.length && timingSafeEqual(a, b);
}
async function commandInput(req: IncomingMessage): Promise<{command: string; input: unknown}> {
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of req) {
    const data = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    bytes += data.length;
    if (bytes > 1024 * 1024) throw new Error('Command body exceeds 1 MiB');
    chunks.push(data);
  }
  const body: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if (!body || typeof body !== 'object' || !('command' in body) || typeof body.command !== 'string') {
    throw new Error('A command name is required');
  }
  return { command: body.command, input: 'input' in body ? body.input : {} };
}
async function bind(server: Server, port: number): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen({ host: '127.0.0.1', port, exclusive: true }, () => {
      server.removeListener('error', reject);
      resolve();
    });
  });
}
export async function serve(home: string): Promise<Engine> {
  const address: Endpoint = { pid: process.pid, port: portFor(home), token: randomBytes(32).toString('hex'), startedAt: new Date().toISOString() };
  let status: RuntimeStatus['state'] = 'STOPPED';
  let store: Store | undefined;
  let domain: Domain | undefined;
  let project: ProjectConfigStore | undefined;
  let scheduler: Scheduler | undefined;
  let mcp: TaskMcp | undefined;
  let supervisor: ProcessSupervisor | undefined;
  let runner: ClaudeHostRunner | undefined;
  let docker: DockerWorkerRunner | undefined;
  let git: GitDelivery | undefined;
  let external: ExternalIntegration | undefined;
  let reports: Reports | undefined;
  let plans:PlanWorkflow|undefined;
  let requests:WorkRequests|undefined;
  let observerTimer: ReturnType<typeof setInterval> | undefined;
  let observerCycle: Promise<unknown> | undefined;
  const gitWork=new Map<string,Promise<unknown>>();
  const gitFailures=new Map<string,string>();
  /** Submissions without a source candidate whose runs changed nothing unexpected. */
  const asExpected=new Set<string>();
  let dockerCapability: Awaited<ReturnType<DockerWorkerRunner['probe']>> | undefined;
  let capability: Awaited<ReturnType<ClaudeHostRunner['probe']>> | undefined;
  const launches=new Set<Promise<unknown>>(), completions=new Set<Promise<unknown>>();
  const yielding=new Set<string>();
  let scheduled=false;
  const sessionActivity=(id:string):SessionActivity=>{
    const process=supervisor!.get(id),metadata=(process?.metadata??docker!.get(id)?.metadata) as {profile?:{name?:string;model?:string}}|undefined;
    return {profileName:metadata?.profile?.name,model:metadata?.profile?.model,lastActivityAt:process?.lastActivityAt};
  };
  const settle=(r:ProcessResult)=>{
    if(r.settled&&domain!.get<Attempt>('attempt',r.attemptId).status==='RUNNING'){external?.settleAttempt(r.attemptId);const checkpoint=r.outcome==='SUCCEEDED'&&external?.checkpointed(domain!.get<Attempt>('attempt',r.attemptId));scheduler!.settle(r.attemptId,checkpoint?'CANCELLED':r.outcome,checkpoint?'External operation wait':r.reason);for(const [id,reason] of gitFailures)if(reason.includes('conflicting write reservation')&&reason.includes(r.attemptId))gitFailures.delete(id);}
    mcp!.revoke(r.attemptId);
  };
  let confirming:Promise<unknown>|undefined,nextWorkerCheck=0;
  /** Docker answered: workers whose end was unknown until now are confirmed and their runs settled. */
  const workerReady=(x:Awaited<ReturnType<DockerWorkerRunner['probe']>>)=>{
    dockerCapability=x;
    if(x.available&&!confirming&&docker!.unconfirmed())confirming=docker!.reconcile(true).then(list=>{if(status==='RUNNING'){list.forEach(settle);kick();}}).catch(e=>console.error('Worker recovery: '+String(e))).finally(()=>{confirming=undefined;});
    return x;
  };
  /** While such workers exist, Docker is asked again by itself; otherwise the owner asks from Settings. */
  const recheckWorker=()=>{
    if(Date.now()<nextWorkerCheck||confirming||!docker!.unconfirmed())return;
    nextWorkerCheck=Date.now()+30000;
    void docker!.probe().then(x=>{if(status==='RUNNING')workerReady(x);}).catch(e=>console.error('Docker worker check: '+String(e)));
  };
  const processCandidate=async(t:Task,sub:Submission)=>{
    if(!git||status!=='RUNNING')return;
    const candidate=await git.capture(t.id,sub.id);
    if(candidate.status==='READY'&&candidate.digest){
      domain!.execute('task.candidate',{id:t.id,submissionId:sub.id,candidateDigest:candidate.digest,baseline:candidate.repos.map(r=>({repoId:r.repoId,baseline:r.baseline})),changes:{repositories:candidate.repos,observations:git.observations(t.id)}});
      gitFailures.delete(sub.id);
    }else gitFailures.set(sub.id,candidate.reason??'Candidate capture blocked');
  };
  const deliverCandidate=async(t:Task,sub:Submission,review:Review)=>{
    const result=await git!.deliver(t.id,sub.id,{candidateDigest:review.candidateDigest!,commitMessage:review.commitMessage!});
    domain!.execute('task.delivery',{id:t.id,submissionId:sub.id,result:result.status==='PASS'?'PASS':'BLOCKED',details:result});
    if(result.status!=='PASS')gitFailures.set(sub.id,result.reason??'Git delivery blocked');else gitFailures.delete(sub.id);
  };
  const advance=()=>{
    if(!git||status!=='RUNNING')return;
    for(const t of domain!.list<Task>('task').filter(t=>t.status==='IN_REVIEW'&&t.submissionId&&domain!.get<Workflow>('workflow',t.workflowId).status==='ACTIVE')){
      const sub=domain!.get<Submission>('submission',t.submissionId!);
      if(gitWork.has(sub.id)||gitFailures.has(sub.id)||scheduler!.blockingIssues(t).length||external?.waiting(t.id).length)continue;
      if(domain!.list<Attempt>('attempt',{taskId:t.id}).some(a=>['QUEUED','RUNNING'].includes(a.status)))continue;
      let action:Promise<unknown>|undefined;
      if((t.scope.writes.length||t.requiredDelivery)&&!sub.candidateDigest)action=processCandidate(t,sub);
      else{
        const checks=domain!.list<Check>('check',{taskId:t.id}).filter(c=>c.submissionId===sub.id);
        const review=domain!.list<Review>('review',{taskId:t.id}).filter(r=>r.submissionId===sub.id).at(-1);
        if(!t.acceptanceCriteria.every(c=>checks.filter(x=>x.criterionId===c.id).at(-1)?.result==='PASS')||t.requiresReview&&review?.result!=='PASS'||t.humanAcceptance&&t.ownerAcceptedSubmissionId!==sub.id)continue;
        const delivered=domain!.list<Delivery>('delivery',{taskId:t.id}).filter(r=>r.submissionId===sub.id).at(-1)?.result==='PASS';
        if(t.requiredDelivery&&!delivered){if(review?.candidateDigest&&review.commitMessage)action=deliverCandidate(t,sub,review);}
        else if(t.scope.writes.length&&!t.requiredDelivery)action=git.verifyCandidate(t.id,sub.id).then(()=>{domain!.execute('task.accept',{id:t.id});});
        else if(!asExpected.has(sub.id)&&git.observations(t.id).some(o=>o.outsideChanges?.length))action=git.expectOnlyApproved(t.id).then(()=>{asExpected.add(sub.id);});
        else try{domain!.execute('task.accept',{id:t.id});kick();}catch{/* domain exposes unresolved decisions/dependencies */}
      }
      if(action){const work=action.catch(e=>{gitFailures.set(sub.id,String(e));}).finally(()=>{gitWork.delete(sub.id);kick();});gitWork.set(sub.id,work);}
    }
  };
  /** Ends a workflow with its runs: nothing new starts, waiting runs are dropped, running agents are stopped. */
  const cancelWorkflow=async(id:string,reason:unknown)=>{
    if(typeof reason!=='string'||!reason.trim())throw Error('reason must be a non-empty string');
    const live=(state:string)=>domain!.list<Attempt>('attempt',{workflowId:id}).filter(a=>a.status===state);
    if(domain!.get<Workflow>('workflow',id).status==='ACTIVE')domain!.execute('workflow.pause',{id});
    for(const a of live('QUEUED'))scheduler!.settle(a.id,'CANCELLED','Workflow cancelled');
    await Promise.race([Promise.allSettled(live('RUNNING').map(a=>docker!.owns(a.id)?docker!.stop(a.id,'Workflow cancelled'):supervisor!.stop(a.id,'Workflow cancelled'))),new Promise(r=>setTimeout(r,7000))]);
    for(let i=0;i<10&&live('RUNNING').length;i++)await new Promise(r=>setTimeout(r,100));
    if(live('RUNNING').length)throw Error('The work is paused, but an agent is still stopping. Cancel again in a moment');
    return domain!.execute('workflow.cancel',{id,reason});
  };
  const kick=()=>{
    if(status!=='RUNNING'||scheduled||!runner)return;
    scheduled=true;queueMicrotask(()=>{
      scheduled=false;if(status!=='RUNNING')return;
      try{requests!.advance();for(const a of scheduler!.schedule()){
        const details=a.details&&typeof a.details==='object'?a.details as Record<string,unknown>:{};
        const selected=project!.getProfile(a.profileId).executionContext==='container'?docker!:runner!;
        const observe=a.taskId&&['implementation','assistance'].includes(a.kind);
        const p=(async()=>{if(observe)await git!.beforeAttempt(a);if(status!=='RUNNING')throw Error('Runtime stop');const credentials=await external!.credentials();if(status!=='RUNNING')throw Error('Runtime stop');const prior=details.context??scheduler!.intent(a).continuation;const jobs=a.taskId?external!.continuation(a.taskId):[];return selected.launch(a,{credentials:credentials.values,resume:typeof details.resumeAttemptId==='string'?details.resumeAttemptId:undefined,context:jobs.length||credentials.diagnostics.length?{prior,externalOperations:jobs,credentialDiagnostics:credentials.diagnostics}:prior});})().then(process=>{
          const done=process.completion.then(async r=>{if(observe&&r.settled)try{await git!.afterAttempt(a);}catch(e){r={...r,outcome:'FAILED',reason:'Source observation failed: '+String(e)};}settle(r);kick();}).catch(e=>console.error('Session settlement: '+String(e)));
          completions.add(done);void done.finally(()=>completions.delete(done));
        }).catch(e=>{
          const r=supervisor!.get(a.id);
          if((!docker?.owns(a.id)&&(!r||r.state==='EXITED'))||docker?.get(a.id)?.state==='EXITED')settle({attemptId:a.id,settled:true,outcome:'FAILED',reason:String(e),code:null,signal:null});
          else console.error('Session launch requires reconciliation: '+a.id);
          kick();
        });
        launches.add(p);void p.finally(()=>launches.delete(p));
      }
      advance();
      const requestedYields=new Map(assistanceYields(scheduler!).map(id=>[id,'Yielded for specialist']));
      for(const a of domain!.list<Attempt>('attempt').filter(a=>a.status==='RUNNING'&&a.taskId&&['implementation','assistance'].includes(a.kind))){
        if(external?.shouldYield(a))requestedYields.set(a.id,'External operation wait');
        if(domain!.eligibility(a.taskId!).reasons.some(r=>r.code==='OWNER_DECISION')&&scheduler!.reports(a.id).some(r=>r.action==='report_continuation'))requestedYields.set(a.id,'Owner decision wait');
      }
      for(const [id,reason] of requestedYields){
        if(yielding.has(id))continue;yielding.add(id);
        const stop=docker?.owns(id)?docker.stop(id,reason):supervisor!.stop(id,reason);
        void stop.catch(e=>console.error('Assistance yield blocked: '+String(e))).finally(()=>yielding.delete(id));
      }}catch(e){console.error('Scheduler: '+String(e));}
    });
  };
  let runId: number | undefined;
  let stopping: Promise<void> | undefined;
  let recovery: Promise<void> | undefined;
  const result = (): RuntimeStatus => ({ state: status, version: VERSION, dataHome: home, pid: process.pid, startedAt: address.startedAt, now: new Date().toISOString(), ...(status==='RECOVERING'?{reason:'Reconciling recorded process/container ownership before admission'}:{}) });
  const server = createServer((req, res) => {
    if(req.url==='/mcp'){
      if(status!=='RUNNING'||!mcp){json(res,503,{ok:false,error:{code:'NOT_RUNNING',message:'Engine is not ready'}});return;}
      void mcp.handle(req,res).finally(kick);return;
    }
    if (!authenticated(req.headers.authorization, address.token)) {
      json(res, 401, { ok: false, error: { code: 'UNAUTHORIZED', message: 'Invalid session' } });
      return;
    }
    if (req.method === 'GET' && req.url === '/status') {
      json(res, 200, { ok: true, data: result() });
      return;
    }
    if (req.method === 'POST' && req.url === '/command') {
      if (status !== 'RUNNING' || !domain) {
        json(res, 503, { ok: false, error: { code: 'NOT_RUNNING', message: 'Engine is not ready' } });
        return;
      }
      void commandInput(req).then(async ({ command, input }) => {
        if (status !== 'RUNNING' || !domain) throw new Error('Engine is not running');
        let output: unknown;
        if(gitWork.size&&['task.edit','plan.edit','task.reopen','task.cancel','workflow.cancel','plan.finish'].includes(command))throw Error('Wait for current source evidence/delivery operation to settle');
        if(command==='project.configure'){
          if(gitWork.size&&input&&typeof input==='object'&&('repositories' in input||'services' in input||'policy' in input||'execution' in input&&input.execution&&typeof input.execution==='object'&&('workerImage' in input.execution||'environment' in input.execution)))throw Error('Wait for current Git operation before material configuration changes');
          store!.db.exec('BEGIN IMMEDIATE');
          try{output=project!.dispatch(command,input);store!.db.exec('COMMIT');}
          catch(e){store!.db.exec('ROLLBACK');throw e;}
          if(dockerCapability?.image!==project!.get().execution.workerImage){dockerCapability=undefined;void docker!.probe().then(c=>{workerReady(c);kick();}).catch(e=>console.error('Docker worker check: '+String(e)));}
        }else if(command.startsWith('project.'))output=project!.dispatch(command,input);
        else if(command.startsWith('request.'))output=requests!.execute(command,input);
        else if(command.startsWith('plan.'))output=plans!.dispatch(command,input);
        else if(command==='workflow.approve'&&input&&typeof input==='object'&&'id' in input&&typeof input.id==='string'&&domain.get<Workflow>('workflow',input.id).type==='PLAN')output=plans!.dispatch('plan.approve',input);
        else if(command==='workflow.approve')throw Error('Use request.authorize to authorize a specific Work Request solution');
        else if(['workflow.start','workflow.resume'].includes(command)&&input&&typeof input==='object'&&'id' in input&&typeof input.id==='string'&&domain.get<Workflow>('workflow',input.id).type==='REQUEST')output=requests!.execute('request.start',input);
        else if(command==='task.edit'&&input&&typeof input==='object'&&'id' in input&&typeof input.id==='string'&&domain.get<Workflow>('workflow',domain.get<Task>('task',input.id).workflowId).type==='PLAN')output=plans!.dispatch('plan.edit',{...input,id:domain.get<Task>('task',input.id).workflowId,taskId:input.id});
        else if(command.startsWith('service.')||command.startsWith('external.'))output=await external!.dispatch(command,input);
        else if(command.startsWith('report.'))output=reports!.dispatch(command,input);
        else if(command.startsWith('scheduler.'))output=scheduler!.dispatch(command,input);
        else if(command==='delivery.status')output={deliveries:git!.list(),failures:[...gitFailures].map(([submissionId,reason])=>({submissionId,reason}))};
        else if(command==='delivery.changes'){const p=input as {taskId?:unknown;repoId?:unknown;path?:unknown}|undefined;
          if(typeof p?.taskId!=='string')throw Error('taskId is required');
          if(p.path===undefined&&p.repoId===undefined)output=await git!.changes(p.taskId);
          else if(typeof p.repoId==='string'&&typeof p.path==='string')output=await git!.fileDiff(p.taskId,p.repoId,p.path);
          else throw Error('Give both repoId and path to read the diff of one file');}
        else if(command==='overview.get')output={runtime:result(),
          readiness:{claude:capability?{available:capability.available,reason:capability.reason}:null,worker:dockerCapability?{available:dockerCapability.available,reason:dockerCapability.reason}:null},
          ...overview(domain,project!,scheduler!,{session:sessionActivity,commits:id=>git!.commits(id)})};
        else if(command==='delivery.retry'&&input&&typeof input==='object'&&'submissionId' in input&&typeof input.submissionId==='string'){gitFailures.delete(input.submissionId);output={requested:true};}
        else if(command==='delivery.keepUnexpected'){const p=input as {taskId?:unknown;reason?:unknown}|undefined;
          if(typeof p?.taskId!=='string')throw Error('taskId is required');
          output=await git!.keepUnexpected(p.taskId,p.reason);const {submissionId}=domain.get<Task>('task',p.taskId);if(submissionId)gitFailures.delete(submissionId);}
        else if(command==='session.probe'){capability=await runner!.probe();output=capability;}
        else if(command==='session.checkModel')output=await runner!.checkModel((input as {model?:unknown}|undefined)?.model);
        else if(command==='session.workerProbe')output=workerReady(await docker!.probe());
        else if(command==='session.list')output=supervisor!.list().map(brief);
        else if(command==='session.containers')output=docker!.list().map(brief);
        else if(command==='session.get'&&input&&typeof input==='object'&&'id' in input&&typeof input.id==='string')output={process:supervisor!.get(input.id)??null,container:docker!.get(input.id)??null};
        else if(command==='session.logs'&&input&&typeof input==='object'&&'id' in input&&typeof input.id==='string')output=supervisor!.logs(input.id);
        else if(command==='session.stop'&&input&&typeof input==='object'&&'id' in input&&typeof input.id==='string')output=await (docker!.owns(input.id)?docker!.stop(input.id,'Operator interruption'):supervisor!.stop(input.id,'Operator interruption'));
        else if(['attempt.create','attempt.start','attempt.finish','task.start','task.submit','task.candidate','task.review','task.check','task.delivery','task.accept'].includes(command))throw new Error('Operation is engine-supervised; use workflow and scheduler commands');
        else if(command==='workflow.cancel'&&input&&typeof input==='object'&&'id' in input&&typeof input.id==='string'&&'stopRunning' in input&&input.stopRunning===true)output=await cancelWorkflow(input.id,'reason' in input?input.reason:undefined);
        else if(command==='task.create'&&project!.get().policy.requireOwnerAcceptance&&input&&typeof input==='object'&&!('parentId' in input))output=domain.execute(command,{...input,humanAcceptance:true});
        else if(command==='task.edit'&&project!.get().policy.requireOwnerAcceptance&&input&&typeof input==='object'&&'id' in input&&typeof input.id==='string'&&!domain.get<Task>('task',input.id).parentId&&'patch' in input&&input.patch&&typeof input.patch==='object')output=domain.execute(command,{...input,patch:{...input.patch,humanAcceptance:true}});
        else output=domain.execute(command, input);
        json(res, 200, { ok: true, data: output ?? null });
        kick();
      }).catch(e => {
        if (!res.headersSent && !res.destroyed) json(res, 400, { ok: false, error: { code: 'COMMAND_FAILED', message: e instanceof Error ? e.message : String(e) } });
      });
      return;
    }
    if (req.method === 'POST' && req.url === '/stop') {
      status = 'STOPPING';
      json(res, 202, { ok: true, data: result() });
      res.once('finish', () => void stop().catch(e => { console.error(String(e)); process.exitCode = 1; }));
      return;
    }
    json(res, 404, { ok: false, error: { code: 'NOT_FOUND', message: 'Unknown command' } });
  });
  server.requestTimeout = 10000;
  server.headersTimeout = 5000;
  const stop = (): Promise<void> => stopping ??= (async () => {
    status = 'STOPPING';
    if(observerTimer)clearInterval(observerTimer);
    try {
      await recovery?.catch(()=>{});
      await Promise.allSettled([...launches]);
      await docker?.stopAll('Runtime stop');
      await supervisor?.stopAll('Runtime stop');
      await Promise.allSettled([...completions]);
      await confirming;
      await Promise.allSettled([...gitWork.values()]);
      await observerCycle?.catch(()=>{});
      await external?.settleObservers();
      if (runId !== undefined) store?.finishRun(runId);
    }
    finally {
      store?.close();
      // Keep the exclusive listener until state cleanup finishes.
      try { await clearEndpoint(home, address.token); }
      finally {
        await new Promise<void>((resolve, reject) => {
          server.close(e => e ? reject(e) : resolve());
          server.closeIdleConnections();
        });
      }
    }
  })();
  // The deterministic, exclusive host listener is acquired before any DB mutation.
  await bind(server, address.port);
  try {
    store = new Store(home);
    domain = new Domain(store.db);
    project = new ProjectConfigStore(store.db, { dataHome: home, profileUses: id => {
      const d=domain!, open=new Set(d.list<Workflow>('workflow').filter(w=>w.status!=='COMPLETED'&&w.status!=='CANCELLED').map(w=>w.id));
      const tasks=d.list<Task>('task').filter(t=>open.has(t.workflowId)&&t.status!=='CANCELLED');
      // A yielded helper continues later with the profile that it started with.
      const runs=d.list<Attempt>('attempt').filter(a=>a.profileId===id&&(['QUEUED','RUNNING'].includes(a.status)||a.kind==='assistance'&&tasks.some(t=>t.id===a.taskId&&t.status!=='COMPLETED')));
      return [...new Set([...tasks.filter(t=>t.primaryAgent===id||t.contributingAgents.includes(id)).map(t=>'task "'+t.title+'"'),
        ...runs.map(a=>a.kind+' run'+(a.taskId?' of task "'+d.get<Task>('task',a.taskId).title+'"':' of "'+d.get<Workflow>('workflow',a.workflowId).title+'"'))])];
    }, canChangeMaterial: (before,after,changes,authorization) => {
      const changedRepos = new Set([...before.repositories,...after.repositories]
        .filter(r=>JSON.stringify(before.repositories.find(x=>x.id===r.id))!==JSON.stringify(after.repositories.find(x=>x.id===r.id))).map(r=>r.id));
      const global = changes.some(x=>x!=='repositories') || [...before.repositories,...after.repositories].some(r=>changedRepos.has(r.id)&&r.kind==='reference');
      const d=domain!, ids=new Set<string>();
      const open=d.list<Workflow>('workflow').filter(w=>w.status!=='COMPLETED'&&w.status!=='CANCELLED');
      const tasks=d.list<Task>('task').filter(t=>open.some(w=>w.id===t.workflowId)&&t.approved&&t.status!=='CANCELLED'&&t.status!=='COMPLETED'); // Delivered work stays delivered.
      for(const t of tasks)if(global||t.scope.writes.some(p=>changedRepos.has(p.repoId))||t.references.length>0||t.scope.writes.length===0)ids.add(t.id);
      // Propagate revalidation to assembled parent outcomes and consumers, not unrelated siblings.
      let grew=true;while(grew){grew=false;for(const t of tasks){if(ids.has(t.id))continue;if(t.dependencies.some(p=>ids.has(p))||tasks.some(c=>c.parentId===t.id&&ids.has(c.id))||(t.parentId&&tasks.find(p=>p.id===t.parentId)?.dependencies.some(p=>ids.has(p)))){ids.add(t.id);grew=true;}}}
      const live=d.list<Attempt>('attempt').filter(a=>open.some(w=>w.id===a.workflowId)&&['RUNNING','QUEUED'].includes(a.status));
      if(live.some(a=>!a.taskId||ids.has(a.taskId)||tasks.some(t=>t.id===a.taskId&&t.parentId&&ids.has(t.parentId))))return false;
      if(!ids.size)return true;
      if(!authorization||typeof authorization!=='object'||!('taskIds' in authorization)||!Array.isArray(authorization.taskIds)||!('reason' in authorization)||typeof authorization.reason!=='string'||!authorization.reason.trim())return false;
      if(authorization.taskIds.length!==ids.size||[...ids].some(id=>!Array.isArray(authorization.taskIds)||!authorization.taskIds.includes(id)))throw new Error('Confirm affected task IDs: '+[...ids].join(', '));
      if(tasks.some(t=>ids.has(t.id)&&t.scope.writes.some(p=>!after.repositories.some(r=>r.id===p.repoId&&r.kind==='project'&&r.baseline))))throw new Error('Affected task scope must resolve to configured project repositories and approved baselines');
      if(open.some(w=>w.status==='ACTIVE'&&tasks.some(t=>ids.has(t.id)&&t.workflowId===w.id)))throw new Error('Pause affected workflow and settle attempts before material revalidation');
      d.revalidateConfiguration(ids,authorization.reason,after.policy.requireOwnerAcceptance);
      return true;
    }});
    scheduler=new Scheduler(domain,project,a=>{
      const wait=a.taskId?external?.waiting(a.taskId).find(x=>x.code!=='EXTERNAL_FAILED'):undefined;
      if(wait)return wait;
      const profile=project!.get().profiles.find(p=>p.id===a.profileId);
      if(!project!.get().repositories.some(r=>r.kind==='project'))return {code:'PROJECT_REPOSITORY_REQUIRED',detail:'Configure a prepared project repository'};
      if(profile?.executionContext==='container')return dockerCapability?.available&&dockerCapability.image===project!.get().execution.workerImage?undefined:{code:'DOCKER_RUNNER_NOT_AVAILABLE',detail:dockerCapability?.reason??'Check prepared Docker image and daemon'};
      if(!capability?.available)return {code:'CLAUDE_NOT_AVAILABLE',detail:capability?.reason??'Checking configured Claude Code installation'};
      return undefined;
    },t=>{
      const failure=t.status==='IN_REVIEW'&&t.submissionId?gitFailures.get(t.submissionId)?.replace(/^Error: /,''):undefined;
      return [...(external?.waiting(t.id)??[]),...(failure?[{code:failure.startsWith(unexpectedPrefix)?'UNEXPECTED_CHANGES':failure.includes('conflicting write reservation')?'DELIVERY_WAITING':'DELIVERY_BLOCKED',detail:failure}]:[])];
    });
    git=new GitDelivery(domain,project,scheduler.reservations,home);
    external=new ExternalIntegration(domain,project,scheduler);
    plans=new PlanWorkflow(domain,project,scheduler);
    requests=new WorkRequests(domain,scheduler);
    mcp=new TaskMcp(scheduler,external,(a,proposal)=>{if(a.kind==='planning')plans!.checkProposal(a.workflowId,proposal);else if(a.kind==='investigation')requests!.checkProposal(a.workflowId,proposal);});
    supervisor=new ProcessSupervisor(store.db);
    reports=new Reports(domain,supervisor,external.jobs);
    runner=new ClaudeHostRunner(supervisor,project,mcp,{dataHome:home,mcpUrl:'http://127.0.0.1:'+address.port+'/mcp'});
    docker=new DockerWorkerRunner(supervisor,project,mcp,{dataHome:home,mcpUrl:'http://127.0.0.1:'+address.port+'/mcp'});
    runId = store.beginRun(process.pid, address.startedAt);
    status='RECOVERING';
    recovery=(async()=>{
    await publishEndpoint(home,address);
    for(const r of await docker!.reconcile())settle(r);
    for(const r of await supervisor!.reconcile())if(!docker!.owns(r.attemptId))settle(r);
    for(const r of docker!.list().filter(x=>x.state==='EXITED'&&x.outcome))if(domain!.get<Attempt>('attempt',r.attemptId).status==='RUNNING')settle({attemptId:r.attemptId,settled:true,outcome:r.outcome!,reason:r.reason??'Recorded worker exit recovered',code:null,signal:null,providerSessionRef:supervisor!.get(r.attemptId)?.providerSessionRef});
    for(const r of supervisor!.list().filter(x=>x.state==='EXITED'&&x.outcome)){
      if(!docker!.owns(r.attemptId)&&domain!.get<Attempt>('attempt',r.attemptId).status==='RUNNING')settle({attemptId:r.attemptId,settled:true,outcome:r.outcome!,reason:r.reason??'Recorded exit recovered',code:r.code??null,signal:r.signal??null,providerSessionRef:r.providerSessionRef});
    }
    // Supervisor records are persisted before spawn. An admission without a record
    // was interrupted before launch; an existing unknown record retains its reservation.
    for(const a of domain!.list<Attempt>('attempt').filter(x=>x.status==='RUNNING'&&!supervisor!.get(x.id)&&!docker!.owns(x.id)))settle({attemptId:a.id,settled:true,outcome:'FAILED',reason:'Engine interrupted before supervised process launch',code:null,signal:null});
    external!.reconcile();
    git!.reconcileReservations();
    for(const r of scheduler!.reservations.list()){
      if(r.attemptId.startsWith('candidate:')||r.attemptId.startsWith('delivery:'))continue;
      const a=domain!.get<Attempt>('attempt',r.attemptId);
      if(a.status!=='RUNNING'&&((!docker!.owns(a.id)&&(!supervisor!.get(a.id)||supervisor!.get(a.id)?.state==='EXITED'))||docker!.get(a.id)?.state==='EXITED'))scheduler!.reservations.release(a.id);
    }
    })();
    await recovery;
    if(stopping)return {address,stop};
    status='RUNNING';
    observerTimer=setInterval(()=>{if(status!=='RUNNING')return;recheckWorker();if(observerCycle)return;observerCycle=external!.observeDue().then(results=>{if(results.length)kick();}).catch(e=>console.error('External observation: '+String(e))).finally(()=>{observerCycle=undefined;});},1000);
    void runner.probe().then(x=>{capability=x;kick();}).catch(e=>console.error('Claude Code capability check: '+String(e)));
    void docker.probe().then(x=>{nextWorkerCheck=Date.now()+30000;workerReady(x);kick();}).catch(e=>console.error('Docker worker check: '+String(e)));
    kick();
  } catch (e) { await stop(); throw e; }
  return { address, stop };
}
