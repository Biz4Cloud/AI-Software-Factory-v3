import { createServer, type Server, type ServerResponse } from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { Store } from './store.js';
import { clearEndpoint, portFor, publishEndpoint, type Endpoint } from './home.js';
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
    runId = store.beginRun(process.pid, address.startedAt);
    status = 'RUNNING';
    await publishEndpoint(home, address);
  } catch (e) { await stop(); throw e; }
  return { address, stop };
}
