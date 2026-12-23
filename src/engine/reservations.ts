import type { DatabaseSync } from 'node:sqlite';
export interface WritePath { repoId: string; path: string }
export interface Reservation { attemptId:string; writes: WritePath[]; resources:string[] }
export interface Conflict { attemptId:string; subject:string }
export function normalizePath(path: string, caseInsensitive = process.platform === 'win32'): string {
  if (path.startsWith('/') || path.startsWith('\\') || /^[A-Za-z]:/.test(path)) throw new Error('Expected repository-relative path');
  const parts = path.replace(/\\/g, '/').split('/').filter(p => p !== '' && p !== '.');
  if (parts.some(p => p === '..' || p.includes('\0'))) throw new Error('Invalid repository-relative path');
  const normalized = parts.join('/');
  return caseInsensitive ? normalized.toLowerCase() : normalized;
}
function overlaps(a:string,b:string):boolean {
  return !a || !b || a === b || a.startsWith(b + '/') || b.startsWith(a + '/');
}
export function conflicting(candidate:Reservation, active:Reservation[], caseInsensitive = process.platform === 'win32'):Conflict[] {
  const result:Conflict[]=[];
  for(const item of active) {
    if(item.attemptId===candidate.attemptId) continue;
    for(const left of candidate.writes) for(const right of item.writes) {
      if(left.repoId===right.repoId && overlaps(normalizePath(left.path,caseInsensitive),normalizePath(right.path,caseInsensitive))) {
        result.push({attemptId:item.attemptId,subject:left.repoId+':'+left.path});
      }
    }
    for(const resource of candidate.resources) if(item.resources.includes(resource)) result.push({attemptId:item.attemptId,subject:resource});
  }
  return result;
}
export class Reservations {
  constructor(private readonly db:DatabaseSync) {
    db.exec('CREATE TABLE IF NOT EXISTS reservations (attempt_id TEXT PRIMARY KEY, writes TEXT NOT NULL, resources TEXT NOT NULL)');
  }
  list():Reservation[] {
    return this.db.prepare('SELECT attempt_id,writes,resources FROM reservations').all().map(row=>({
      attemptId:String(row.attempt_id), writes:JSON.parse(String(row.writes)), resources:JSON.parse(String(row.resources))
    }));
  }
  acquire(candidate:Reservation):Conflict[] {
    const normal:Reservation={...candidate,writes:candidate.writes.map(w=>({...w,path:normalizePath(w.path)})),resources:[...new Set(candidate.resources)]};
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const conflicts=conflicting(normal,this.list());
      if(!conflicts.length) this.db.prepare('INSERT INTO reservations VALUES (?,?,?) ON CONFLICT(attempt_id) DO UPDATE SET writes=excluded.writes,resources=excluded.resources')
       .run(normal.attemptId,JSON.stringify(normal.writes),JSON.stringify(normal.resources));
      this.db.exec('COMMIT'); return conflicts;
    } catch(e){this.db.exec('ROLLBACK');throw e;}
  }
  release(attemptId:string):void {
    this.db.prepare('DELETE FROM reservations WHERE attempt_id=?').run(attemptId);
  }
}
