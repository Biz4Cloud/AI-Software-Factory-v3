export type RuntimeStatus = {
  state: 'RUNNING' | 'RECOVERING' | 'STOPPED' | 'STOPPING' | 'UNREACHABLE';
  version: string;
  dataHome: string;
  pid?: number;
  startedAt?: string;
  now: string;
  reason?: string;
};
export type CommandResult<T = unknown> =
  | { ok: true; data: T }
  | { ok: false; error: { code: string; message: string } };
export const VERSION = '0.3.0';
