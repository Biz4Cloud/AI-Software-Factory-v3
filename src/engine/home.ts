import { createHash } from 'node:crypto';
import { mkdir, realpath, readFile, writeFile, rename, unlink } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { homedir } from 'node:os';

export interface Endpoint {
  pid: number;
  port: number;
  token: string;
  startedAt: string;
}
export async function dataHome(input?: string): Promise<string> {
  const path = resolve(input ?? process.env.FACTORY_DATA_HOME ?? join(homedir(), '.ai-software-factory'));
  await mkdir(path, { recursive: true, mode: 0o700 });
  return realpath(path);
}
/** Windows hands out ports from 49152 on and reserves blocks of them, where an engine could never listen. */
const dynamicPorts = 49152;
export function portFor(home: string): number {
  const normalized = process.platform === 'win32' ? home.toLowerCase() : home;
  const port = 20000 + createHash('sha256').update(normalized).digest().readUInt32BE(0) % 30000;
  return port < dynamicPorts ? port : port - 10000;
}
export async function readEndpoint(home: string): Promise<Endpoint | undefined> {
  try {
    const value: unknown = JSON.parse(await readFile(join(home, 'runtime.json'), 'utf8'));
    if (!value || typeof value !== 'object') throw new Error('Invalid runtime endpoint');
    const e = value as Partial<Endpoint>;
    if (typeof e.pid !== 'number' || e.port !== portFor(home) || typeof e.token !== 'string' || typeof e.startedAt !== 'string') {
      throw new Error('Invalid runtime endpoint');
    }
    return e as Endpoint;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return;
    throw e;
  }
}
export async function publishEndpoint(home: string, endpoint: Endpoint): Promise<void> {
  const temporary = join(home, 'runtime.' + endpoint.pid + '.tmp');
  await writeFile(temporary, JSON.stringify(endpoint), { mode: 0o600 });
  await rename(temporary, join(home, 'runtime.json'));
}
export async function clearEndpoint(home: string, token: string): Promise<void> {
  const current = await readEndpoint(home);
  if (current?.token === token) await unlink(join(home, 'runtime.json'));
}
