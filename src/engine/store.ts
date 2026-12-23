import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';

export class Store {
  readonly db: DatabaseSync;
  constructor(home: string) {
    this.db = new DatabaseSync(join(home, 'factory.sqlite'));
    this.db.exec(`PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;
      PRAGMA busy_timeout = 1000;
      CREATE TABLE IF NOT EXISTS runtime_runs (
        id INTEGER PRIMARY KEY, pid INTEGER NOT NULL, started_at TEXT NOT NULL,
        ended_at TEXT, outcome TEXT
      );`);
  }
  beginRun(pid: number, startedAt: string): number {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db.prepare("UPDATE runtime_runs SET ended_at=?, outcome='INTERRUPTED' WHERE ended_at IS NULL").run(startedAt);
      const result = this.db.prepare('INSERT INTO runtime_runs(pid,started_at) VALUES (?,?)').run(pid, startedAt);
      this.db.exec('COMMIT');
      return Number(result.lastInsertRowid);
    } catch (e) { this.db.exec('ROLLBACK'); throw e; }
  }
  finishRun(id: number): void {
    this.db.prepare("UPDATE runtime_runs SET ended_at=?, outcome='STOPPED' WHERE id=? AND ended_at IS NULL").run(new Date().toISOString(), id);
  }
  close(): void { this.db.close(); }
}
