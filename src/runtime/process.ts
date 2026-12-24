import { spawn, type ChildProcess } from 'node:child_process';
import type { DatabaseSync } from 'node:sqlite';
import { processControl, windowsTicks, type ProcessControl } from './process-control.js';
import { jobLaunch } from './windows-job.js';

export type Outcome='SUCCEEDED'|'FAILED'|'CANCELLED';
export interface ProcessRecord {
 attemptId:string;executable:string;cwd:string;metadata?:unknown;state:'STARTING'|'RUNNING'|'EXITED'|'BLOCKED';
 requestedAt:string;startedAt?:string;endedAt?:string;lastActivityAt?:string;lastOutputAt?:string;pid?:number;identity?:string;tree?:Record<string,string>;exitTicks?:string;
 providerSessionRef?:string;code?:number|null;signal?:string|null;reason?:string;outcome?:Outcome;continuation?:unknown;
}
export interface ProcessResult {attemptId:string;settled:boolean;outcome:Outcome;reason:string;code:number|null;signal:string|null;providerSessionRef?:string;}
export interface ProcessSpec {
 attemptId:string;executable:string;args:string[];cwd:string;env?:NodeJS.ProcessEnv;input?:string;
 deadlineMs:number;metadata?:unknown;redact?:string[];
 /** Windows only: run inside a kill-on-close Job Object so that no background process survives. POSIX hosts use the process group. */
 contain?:boolean;
 onLine?:(stream:'stdout'|'stderr',line:string)=>{sessionRef?:string;providerError?:string;meaningful?:boolean}|void;
 validateResult?:()=>string|undefined;
}
export interface ManagedProcess {record:ProcessRecord;completion:Promise<ProcessResult>;stop(reason:string):Promise<ProcessResult>;}
const now=()=>new Date().toISOString(),sleep=(ms:number)=>new Promise<void>(resolve=>setTimeout(resolve,ms));
const control=async()=>{
 const {control:c,reason}=await processControl();
 if(!c)throw Error(reason);
 return c;
};
const tickNow=()=>String(windowsTicks(Date.now()));
/** Unknown state rejects; an empty map means no process that can be proven owned remains (see ProcessControl.members for the Windows limit). */
async function owned(c:ProcessControl,r:ProcessRecord,maxAgeMs?:number):Promise<Map<number,string>>{
 if(!r.pid)return new Map();
 if(c.ownedOnly&&!r.tree)throw Error('Process identity was not recorded; ownership cannot be verified');
 return c.members(r.pid,r.tree,r.exitTicks,maxAgeMs);
}
async function alive(c:ProcessControl,r:ProcessRecord):Promise<boolean>{return (await owned(c,r)).size>0;}
/** Verify the recorded leader before the first POSIX signal; Windows members are proven individually by creation time.
 * `leaderExited`: this engine saw its own child exit. A process group id is not reused while the group has members, so the
 * remaining group is still ours. After a restart nobody witnessed the exit, and a missing leader stays unproven. */
async function terminate(c:ProcessControl,r:ProcessRecord,leaderExited=false):Promise<boolean>{
 const pid=r.pid,expected=r.identity;
 if(!pid)return true;
 const before=await owned(c,r);
 if(!before.size)return true;
 if(!c.ownedOnly){
  const current=await c.identity(pid);
  if(!expected||!current&&!leaderExited)return false;
  if(current&&current!==expected)return true; // old leader no longer exists; never signal reused PID
 }
 await c.signal(pid,'TERM',before);
 for(let i=0;i<10;i++){if(!await alive(c,r))return true;await sleep(100);}
 const after=await owned(c,r);
 if(!after.size)return true;
 if(!c.ownedOnly){
  const leader=await c.identity(pid);
  if(leader&&leader!==expected)return true;
  if(leader!==expected&&![...after].some(([member,start])=>before.get(member)===start))return false;
 }
 await c.signal(pid,'KILL',after);
 for(let i=0;i<10;i++){if(!await alive(c,r))return true;await sleep(100);}
 return !await alive(c,r);
}
/** Persisted descendant snapshot (Windows only) so recovery can prove ownership after the leader has exited. */
async function refreshTree(c:ProcessControl,r:ProcessRecord,maxAgeMs=0):Promise<boolean>{
 if(!c.ownedOnly||!r.pid||!r.tree)return false;
 const found=await c.members(r.pid,r.tree,r.exitTicks,maxAgeMs);
 let changed=false;
 for(const [id,identity] of found)if(r.tree[String(id)]!==identity){r.tree[String(id)]=identity;changed=true;}
 return changed;
}
/** Owns the supervised launch: POSIX process groups, or a creation-time-verified tree on Windows. Unknown orphan identities are conservative blockers. */
export class ProcessSupervisor {
 private active=new Map<string,ManagedProcess>();
 constructor(private readonly db:DatabaseSync){
  db.exec(`CREATE TABLE IF NOT EXISTS runtime_processes(id TEXT PRIMARY KEY,body TEXT NOT NULL);
   CREATE TABLE IF NOT EXISTS runtime_logs(seq INTEGER PRIMARY KEY,attempt_id TEXT NOT NULL,stream TEXT NOT NULL,at TEXT NOT NULL,line TEXT NOT NULL);
   CREATE INDEX IF NOT EXISTS runtime_log_attempt ON runtime_logs(attempt_id,seq);`);
 }
 private save(record:ProcessRecord){this.db.prepare('INSERT INTO runtime_processes VALUES (?,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body').run(record.attemptId,JSON.stringify(record));}
 get(attemptId:string):ProcessRecord|undefined{const r=this.db.prepare('SELECT body FROM runtime_processes WHERE id=?').get(attemptId);return r?JSON.parse(String(r.body)):undefined;}
 list():ProcessRecord[]{return this.db.prepare('SELECT body FROM runtime_processes ORDER BY rowid').all().map(r=>JSON.parse(String(r.body)));}
 logs(attemptId:string,limit=200){return this.db.prepare('SELECT seq,stream,at,line FROM runtime_logs WHERE attempt_id=? ORDER BY seq DESC LIMIT ?').all(attemptId,Math.min(1000,Math.max(1,Math.trunc(limit)))).reverse();}
 continuation(attemptId:string,value:unknown){const r=this.active.get(attemptId)?.record??this.get(attemptId);if(!r)throw Error('Unknown process attempt');r.continuation=value;this.save(r);}
 private log(r:ProcessRecord,stream:string,line:string){
  r.lastOutputAt=now();this.db.prepare('INSERT INTO runtime_logs(attempt_id,stream,at,line) VALUES (?,?,?,?)').run(r.attemptId,stream,r.lastOutputAt,line.slice(0,8192));
  this.db.prepare('DELETE FROM runtime_logs WHERE attempt_id=? AND seq < COALESCE((SELECT seq FROM runtime_logs WHERE attempt_id=? ORDER BY seq DESC LIMIT 1 OFFSET 999),0)').run(r.attemptId,r.attemptId);
  this.save(r);
 }
 async launch(spec:ProcessSpec):Promise<ManagedProcess>{
  const c=await control();
  if(this.get(spec.attemptId))throw Error('Attempt already has a process identity; create a new attempt');
  if(!Number.isSafeInteger(spec.deadlineMs)||spec.deadlineMs<=0||spec.deadlineMs>2147483647)throw Error('Unsupported process deadline');
  const r:ProcessRecord={attemptId:spec.attemptId,executable:spec.executable,cwd:spec.cwd,metadata:spec.metadata,state:'STARTING',requestedAt:now()};
  this.save(r); // persist before launching
  // Inside JSON output a value is escaped, and escaped once more when a tool result carries JSON itself.
  const escaped=(s:string)=>JSON.stringify(s).slice(1,-1);
  const secrets=[...new Set((spec.redact??[]).filter(Boolean).flatMap(s=>[s,escaped(s),escaped(escaped(s))]))].sort((a,b)=>b.length-a.length);
  const sanitize=(line:string)=>{for(const secret of secrets)line=line.split(secret).join('[REDACTED]');return line;};
  const launchTicks=tickNow(); // taken before spawn so it never post-dates the child's creation time
  let child:ChildProcess;
  const job=spec.contain&&process.platform==='win32';
  const target=job?jobLaunch(spec.executable,spec.args,spec.env??process.env):{executable:spec.executable,args:spec.args,env:spec.env??process.env};
  // PowerShell exits silently without a console, so the job wrapper cannot be detached.
  try{child=spawn(target.executable,target.args,{cwd:spec.cwd,env:target.env,detached:!job,windowsHide:true,stdio:['pipe','pipe','pipe'],shell:false});}
  catch(e){r.state='EXITED';r.endedAt=now();r.outcome='FAILED';r.reason='Launch failed: '+(e instanceof Error?e.message:String(e));this.save(r);throw e;}
  let stopped:string|undefined,providerError:string|undefined,launchError:string|undefined,finish!: (v:ProcessResult)=>void;
  let identityReady:Promise<void>=Promise.resolve();
  const completion=new Promise<ProcessResult>(resolve=>{finish=resolve;});
  let finalizing=false,treeTimer:NodeJS.Timeout|undefined,snapshotBusy=false;
  const deadline=setTimeout(()=>{void stop('Session deadline exceeded');},spec.deadlineMs);
  const exited=()=>child.exitCode!==null||child.signalCode!==null;
  const finalize=async(code:number|null,signal:NodeJS.Signals|null)=>{
   if(finalizing)return;finalizing=true;clearTimeout(deadline);
   await identityReady;if(treeTimer)clearInterval(treeTimer);
   if(!stopped&&!launchError&&!providerError&&code===0&&spec.validateResult)providerError=spec.validateResult();
   let settled=true,reason=stopped??launchError??providerError??(code===0?'Process exited normally':'Process exited with code '+code+(signal?' / '+signal:''));
   try{
    if(r.pid&&await alive(c,r)){
     if(c.ownedOnly){settled=await terminate(c,r,exited());if(!settled)reason='Owned process tree did not settle';}
     else{
      const current=await c.identity(r.pid);
      // A reused group leader is not our process. Never signal it.
      if(current&&r.identity&&current!==r.identity){settled=true;}
      else if(!r.identity){settled=false;reason='Process group survived without verified launch identity';}
      else {settled=await terminate(c,r,exited());if(!settled)reason='Process group did not settle';}
     }
    }
   }catch(e){settled=false;reason='Could not verify process group settlement: '+String(e);}
   const outcome=stopped?(stopped==='Session deadline exceeded'?'FAILED':'CANCELLED'):!launchError&&!providerError&&code===0&&!signal?'SUCCEEDED':'FAILED';
   r.state=settled?'EXITED':'BLOCKED';r.reason=sanitize(reason);r.code=code;r.signal=signal;r.outcome=outcome;
   if(settled)r.endedAt=now();
   this.save(r);this.active.delete(r.attemptId);
   finish({attemptId:r.attemptId,settled,outcome,reason:r.reason,code,signal,providerSessionRef:r.providerSessionRef});
  };
  const stop=async(reason:string):Promise<ProcessResult>=>{
   if(finalizing)return completion;
   stopped=reason;await identityReady;
   try{if(r.pid){if(c.ownedOnly&&r.tree)await refreshTree(c,r);if(!(await terminate(c,r,exited())))void finalize(null,null);}}
   catch(e){launchError='Could not terminate process: '+String(e);void finalize(null,null);}
   setTimeout(()=>{if(!finalizing)void finalize(null,null);},2500).unref();
   return completion;
  };
  const managed:ManagedProcess={record:r,completion,stop};
  this.active.set(r.attemptId,managed);
  const streams=[['stdout',child.stdout],['stderr',child.stderr]] as const;
  for(const [kind,stream] of streams){
   let pending='';
   stream?.setEncoding('utf8');
   const emit=(line:string)=>{
    if(!line.trim()||r.state==='EXITED'||r.state==='BLOCKED')return;
    // The provider's own events are read as they came: a short secret could otherwise break them. Only the redacted line is stored.
    try{const info=spec.onLine?.(kind,line);if(info?.sessionRef)r.providerSessionRef=info.sessionRef;if(info?.providerError)providerError=info.providerError;if(info?.meaningful)r.lastActivityAt=now();}
    catch{/* diagnostic parsing is not process success/failure */}
    this.log(r,kind,sanitize(line));
   };
   stream?.on('data',(chunk:string)=>{
    pending+=chunk;
    let end:number;while((end=pending.indexOf('\n'))>=0){emit(pending.slice(0,end));pending=pending.slice(end+1);}
    if(pending.length>256*1024){emit(pending.slice(0,8192)+' [line truncated]');pending='';}
   });
   stream?.on('end',()=>{emit(pending);pending='';});
  }
  await new Promise<void>(resolve=>{
   child.once('spawn',()=>{
    r.pid=child.pid;r.startedAt=now();r.state='RUNNING';this.save(r);
    identityReady=(async()=>{try{if(r.pid){const id=await c.identity(r.pid); // rejects when the process table cannot be read: ownership then stays unknown
     if(c.ownedOnly&&!id)r.tree={[String(r.pid)]:'win:'+launchTicks}; // leader already exited: orphans are bounded by the launch time
     else r.identity=id;}
     if(c.ownedOnly&&r.pid&&r.identity){r.tree={[String(r.pid)]:r.identity};const snap=()=>{if(finalizing||snapshotBusy)return;snapshotBusy=true;void refreshTree(c,r,1500).then(changed=>{if(changed&&!finalizing)this.save(r);}).catch(()=>{}).finally(()=>{snapshotBusy=false;});};if(!finalizing){setTimeout(snap,500).unref();treeTimer=setInterval(snap,2000);treeTimer.unref();}}this.save(r);}catch(e){this.log(r,'engine','Process identity unavailable: '+String(e));}})();
    resolve();
   });
   child.once('error',e=>{launchError='Launch error: '+e.message;this.log(r,'engine',launchError);resolve();});
   child.once('exit',(code,signal)=>{
    // A leaked child can hold stdout/stderr open after the leader has exited. Settle its group
    // promptly; close still drains buffered logs in the ordinary path.
    if(c.ownedOnly)r.exitTicks=String(windowsTicks(Date.now()));
    void (async()=>{await identityReady;if(c.ownedOnly&&await refreshTree(c,r))this.save(r);if(r.pid&&(r.identity||c.ownedOnly)&&await alive(c,r))await terminate(c,r,true);})().catch(e=>{launchError='Failed to settle child group: '+String(e);});
    setTimeout(()=>{if(!finalizing)void finalize(code,signal);},2500).unref();
   });
   child.once('close',(code,signal)=>void finalize(code,signal));
  });
  child.stdin?.on('error',()=>{/* terminated process can close stdin before consuming prompt */});
  child.stdin?.end(spec.input??'');
  return managed;
 }
 async stopAll(reason:string){return Promise.all([...this.active.values()].map(x=>x.stop(reason)));}
 async stop(attemptId:string,reason:string){const a=this.active.get(attemptId);if(!a)throw Error('No active supervised process');return a.stop(reason);}
 /** Restart: only terminate a survivor proven by persisted platform identity (leader identity on POSIX, creation-time tree on Windows). */
 async reconcile():Promise<ProcessResult[]>{
  const result:ProcessResult[]=[];
  for(const r of this.list().filter(x=>x.state!=='EXITED'&&!this.active.has(x.attemptId))){
   let settled=false,reason='Cannot prove launch/ownership after restart';
   try{
    const c=await control();
    if(r.pid&&c.ownedOnly){
     // Windows has no group: only the recorded creation-time tree can prove ownership.
     if(r.tree){
      if(!(await alive(c,r))){settled=true;reason='Recorded process tree no longer exists';}
      else{settled=await terminate(c,r);reason=settled?'Recovered and stopped orphaned process tree':'Orphaned process tree would not terminate';}
     }
    }else if(r.pid){
     const current=await c.identity(r.pid);
     if(r.identity&&current===r.identity){settled=await terminate(c,r);reason=settled?'Recovered and stopped orphaned process':'Orphaned process would not terminate';}
     else if(!(await alive(c,r))){settled=true;reason='Recorded process group no longer exists';}
     else if(current&&r.identity&&current!==r.identity){settled=true;reason='Recorded process identity no longer exists; reused PID was not signaled';}
    }
   }catch(e){reason='Recovery could not establish process ownership: '+String(e);}
   r.state=settled?'EXITED':'BLOCKED';r.reason=reason;r.outcome='FAILED';if(settled)r.endedAt=now();this.save(r);
   result.push({attemptId:r.attemptId,settled,outcome:'FAILED',reason,code:null,signal:null,providerSessionRef:r.providerSessionRef});
  }
  return result;
 }
}
