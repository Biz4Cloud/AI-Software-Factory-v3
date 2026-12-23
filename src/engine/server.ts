import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { Store } from './store.js';
import { clearEndpoint, portFor, publishEndpoint, type Endpoint } from './home.js';
import { Domain, type Workflow, type Attempt, type Task } from '../domain/index.js';
import { ProjectConfigStore } from '../project/config.js';
import { Scheduler } from './scheduler.js';
import { TaskMcp } from '../mcp/task.js';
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
  let runId: number | undefined;
  let stopping: Promise<void> | undefined;
  const result = (): RuntimeStatus => ({ state: status, version: VERSION, dataHome: home, pid: process.pid, startedAt: address.startedAt, now: new Date().toISOString() });
  const server = createServer((req, res) => {
    if(req.url==='/mcp'){
      if(status!=='RUNNING'||!mcp){json(res,503,{ok:false,error:{code:'NOT_RUNNING',message:'Engine is not ready'}});return;}
      void mcp.handle(req,res);return;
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
      void commandInput(req).then(({ command, input }) => {
        if (status !== 'RUNNING' || !domain) throw new Error('Engine is not running');
        let output: unknown;
        if(command==='project.configure'){
          store!.db.exec('BEGIN IMMEDIATE');
          try{output=project!.dispatch(command,input);store!.db.exec('COMMIT');}
          catch(e){store!.db.exec('ROLLBACK');throw e;}
        }else if(command.startsWith('project.'))output=project!.dispatch(command,input);
        else if(command.startsWith('scheduler.'))output=scheduler!.dispatch(command,input);
        else if(['attempt.create','attempt.start','attempt.finish','task.start','task.submit','task.review','task.check','task.delivery'].includes(command))throw new Error('Operation is engine-supervised; use workflow and scheduler commands');
        else if(command==='task.accept'&&input&&typeof input==='object'&&'id' in input&&typeof input.id==='string'&&scheduler!.blockingIssues(domain.get<Task>('task',input.id)).length)throw new Error('Resolve applicable semantic blockers first');
        else if(command==='task.create'&&project!.get().policy.requireOwnerAcceptance&&input&&typeof input==='object'&&!('parentId' in input))output=domain.execute(command,{...input,humanAcceptance:true});
        else if(command==='task.edit'&&project!.get().policy.requireOwnerAcceptance&&input&&typeof input==='object'&&'id' in input&&typeof input.id==='string'&&!domain.get<Task>('task',input.id).parentId&&'patch' in input&&input.patch&&typeof input.patch==='object')output=domain.execute(command,{...input,patch:{...input.patch,humanAcceptance:true}});
        else output=domain.execute(command, input);
        json(res, 200, { ok: true, data: output ?? null });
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
    try { if (runId !== undefined) store?.finishRun(runId); }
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
    scheduler=new Scheduler(domain,project);
    mcp=new TaskMcp(scheduler);
    runId = store.beginRun(process.pid, address.startedAt);
    status = 'RUNNING';
    await publishEndpoint(home, address);
  } catch (e) { await stop(); throw e; }
  return { address, stop };
}
