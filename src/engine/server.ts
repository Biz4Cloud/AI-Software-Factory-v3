import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { Store } from './store.js';
import { clearEndpoint, portFor, publishEndpoint, type Endpoint } from './home.js';
import { Domain, type Workflow, type Attempt, type Task } from '../domain/index.js';
import { ProjectConfigStore } from '../project/config.js';
import { Scheduler } from './scheduler.js';
import { TaskMcp } from '../mcp/task.js';
import { ProcessSupervisor, type ProcessResult } from '../runtime/process.js';
import { ClaudeHostRunner } from '../agents/session.js';
import { DockerWorkerRunner, assistanceYields } from '../runtime/docker.js';
import { VERSION, type RuntimeStatus } from '../contracts/runtime.js';

export interface Engine {
  address: Endpoint;
  stop(): Promise<void>;
}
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
  let dockerCapability: Awaited<ReturnType<DockerWorkerRunner['probe']>> | undefined;
  let capability: Awaited<ReturnType<ClaudeHostRunner['probe']>> | undefined;
  const launches=new Set<Promise<unknown>>(), completions=new Set<Promise<unknown>>();
  const yielding=new Set<string>();
  let scheduled=false;
  const settle=(r:ProcessResult)=>{
    if(r.settled&&domain!.get<Attempt>('attempt',r.attemptId).status==='RUNNING')scheduler!.settle(r.attemptId,r.outcome,r.reason);
    mcp!.revoke(r.attemptId);
  };
  const kick=()=>{
    if(status!=='RUNNING'||scheduled||!runner)return;
    scheduled=true;queueMicrotask(()=>{
      scheduled=false;if(status!=='RUNNING')return;
      try{for(const a of scheduler!.schedule()){
        const details=a.details&&typeof a.details==='object'?a.details as Record<string,unknown>:{};
        const selected=project!.getProfile(a.profileId).executionContext==='container'?docker!:runner!;
        const p=selected.launch(a,{resume:typeof details.resumeAttemptId==='string'?details.resumeAttemptId:undefined,context:details.context}).then(process=>{
          const done=process.completion.then(r=>{settle(r);kick();}).catch(e=>console.error('Session settlement: '+String(e)));
          completions.add(done);void done.finally(()=>completions.delete(done));
        }).catch(e=>{
          const r=supervisor!.get(a.id);
          if((!docker?.owns(a.id)&&(!r||r.state==='EXITED'))||docker?.get(a.id)?.state==='EXITED')settle({attemptId:a.id,settled:true,outcome:'FAILED',reason:String(e),code:null,signal:null});
          else console.error('Session launch requires reconciliation: '+a.id);
          kick();
        });
        launches.add(p);void p.finally(()=>launches.delete(p));
      }
      const requestedYields=new Map(assistanceYields(scheduler!).map(id=>[id,'Yielded for specialist']));
      for(const a of domain!.list<Attempt>('attempt').filter(a=>a.status==='RUNNING'&&a.taskId&&['implementation','assistance'].includes(a.kind))){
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
        if(command==='project.configure'){
          store!.db.exec('BEGIN IMMEDIATE');
          try{output=project!.dispatch(command,input);store!.db.exec('COMMIT');}
          catch(e){store!.db.exec('ROLLBACK');throw e;}
          if(dockerCapability?.image!==project!.get().execution.workerImage){dockerCapability=undefined;void docker!.probe().then(c=>{dockerCapability=c;kick();}).catch(e=>console.error('Docker worker check: '+String(e)));}
        }else if(command.startsWith('project.'))output=project!.dispatch(command,input);
        else if(command.startsWith('scheduler.'))output=scheduler!.dispatch(command,input);
        else if(command==='session.probe'){capability=await runner!.probe();output=capability;}
        else if(command==='session.workerProbe'){dockerCapability=await docker!.probe();output=dockerCapability;}
        else if(command==='session.list')output=supervisor!.list();
        else if(command==='session.containers')output=docker!.list();
        else if(command==='session.logs'&&input&&typeof input==='object'&&'id' in input&&typeof input.id==='string')output=supervisor!.logs(input.id);
        else if(command==='session.stop'&&input&&typeof input==='object'&&'id' in input&&typeof input.id==='string')output=await (docker!.owns(input.id)?docker!.stop(input.id,'Operator interruption'):supervisor!.stop(input.id,'Operator interruption'));
        else if(['attempt.create','attempt.start','attempt.finish','task.start','task.submit','task.review','task.check','task.delivery'].includes(command))throw new Error('Operation is engine-supervised; use workflow and scheduler commands');
        else if(command==='task.accept'&&input&&typeof input==='object'&&'id' in input&&typeof input.id==='string'&&scheduler!.blockingIssues(domain.get<Task>('task',input.id)).length)throw new Error('Resolve applicable semantic blockers first');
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
    try {
      await recovery?.catch(()=>{});
      await Promise.allSettled([...launches]);
      await docker?.stopAll('Runtime stop');
      await supervisor?.stopAll('Runtime stop');
      await Promise.allSettled([...completions]);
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
    project = new ProjectConfigStore(store.db, { dataHome: home, canChangeMaterial: (before,after,changes,authorization) => {
      const changedRepos = new Set([...before.repositories,...after.repositories]
        .filter(r=>JSON.stringify(before.repositories.find(x=>x.id===r.id))!==JSON.stringify(after.repositories.find(x=>x.id===r.id))).map(r=>r.id));
      const global = changes.some(x=>x!=='repositories') || [...before.repositories,...after.repositories].some(r=>changedRepos.has(r.id)&&r.kind==='reference');
      const d=domain!, ids=new Set<string>();
      const open=d.list<Workflow>('workflow').filter(w=>w.status!=='COMPLETED'&&w.status!=='CANCELLED');
      const tasks=d.list<Task>('task').filter(t=>open.some(w=>w.id===t.workflowId)&&t.approved&&t.status!=='CANCELLED');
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
      const profile=project!.get().profiles.find(p=>p.id===a.profileId);
      if(!project!.get().repositories.some(r=>r.kind==='project'))return {code:'PROJECT_REPOSITORY_REQUIRED',detail:'Configure a prepared project repository'};
      if(profile?.executionContext==='container')return dockerCapability?.available&&dockerCapability.image===project!.get().execution.workerImage?undefined:{code:'DOCKER_RUNNER_NOT_AVAILABLE',detail:dockerCapability?.reason??'Check prepared Docker image and daemon'};
      if(!capability?.available)return {code:'CLAUDE_NOT_AVAILABLE',detail:capability?.reason??'Checking configured Claude Code installation'};
      return undefined;
    });
    mcp=new TaskMcp(scheduler);
    supervisor=new ProcessSupervisor(store.db);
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
    for(const r of scheduler!.reservations.list()){
      const a=domain!.get<Attempt>('attempt',r.attemptId);
      if(a.status!=='RUNNING'&&((!docker!.owns(a.id)&&(!supervisor!.get(a.id)||supervisor!.get(a.id)?.state==='EXITED'))||docker!.get(a.id)?.state==='EXITED'))scheduler!.reservations.release(a.id);
    }
    })();
    await recovery;
    if(stopping)return {address,stop};
    status='RUNNING';
    void runner.probe().then(x=>{capability=x;kick();}).catch(e=>console.error('Claude Code capability check: '+String(e)));
    void docker.probe().then(x=>{dockerCapability=x;kick();}).catch(e=>console.error('Docker worker check: '+String(e)));
    kick();
  } catch (e) { await stop(); throw e; }
  return { address, stop };
}
