import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { Store } from './store.js';
import { clearEndpoint, portFor, publishEndpoint, type Endpoint } from './home.js';
import { Domain } from '../domain/index.js';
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
  let runId: number | undefined;
  let stopping: Promise<void> | undefined;
  const result = (): RuntimeStatus => ({ state: status, version: VERSION, dataHome: home, pid: process.pid, startedAt: address.startedAt, now: new Date().toISOString() });
  const server = createServer((req, res) => {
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
        const output = domain.execute(command, input);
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
    runId = store.beginRun(process.pid, address.startedAt);
    status = 'RUNNING';
    await publishEndpoint(home, address);
  } catch (e) { await stop(); throw e; }
  return { address, stop };
}
