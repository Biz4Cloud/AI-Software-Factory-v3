import { execFile } from 'node:child_process';
import { readFile, readdir } from 'node:fs/promises';
import { promisify } from 'node:util';

const exec=promisify(execFile);
export type Signal='TERM'|'KILL';
/**
 * Platform process ownership primitives. `members` returns only processes proven to belong to the supervised
 * launch: the POSIX process group, or on Windows the verified descendants of the launch (no process groups exist).
 */
export interface ProcessControl {
 kind:'proc'|'ps'|'windows';
 /** Windows has no group to anchor ownership: members are proven individually, so a vanished leader does not block cleanup. */
 ownedOnly:boolean;
 identity(pid:number):Promise<string|undefined>;
 /** Rejects when the process state cannot be determined; an empty map means no owned process was found (on Windows, a descendant whose parent exited before any snapshot cannot be found). `maxAgeMs` lets periodic snapshots reuse a recent shared process table. */
 members(pid:number,known?:Record<string,string>,until?:string,maxAgeMs?:number):Promise<Map<number,string>>;
 signal(pid:number,signal:Signal,members:Map<number,string>):Promise<void>;
}
export interface ProcessControlCapability {available:boolean;kind?:ProcessControl['kind'];reason?:string;}
const errno=(e:unknown)=>(e as NodeJS.ErrnoException).code;

function signalGroup(pid:number,signal:Signal){
 try{process.kill(-pid,signal==='TERM'?'SIGTERM':'SIGKILL');}catch(e){if(errno(e)!=='ESRCH')throw e;}
}
async function groupExists(pid:number):Promise<boolean>{
 try{process.kill(-pid,0);return true;}catch(e){if(errno(e)==='ESRCH')return false;throw e;}
}

const readStat=async(pid:number)=>{
 try{
  const raw=await readFile('/proc/'+pid+'/stat','utf8');
  const fields=raw.slice(raw.lastIndexOf(')')+2).split(' ');
  return {state:fields[0],group:Number(fields[2]),start:fields[19]};
 }catch(e){if(errno(e)==='ENOENT'||errno(e)==='ESRCH')return;throw e;}
};
const proc:ProcessControl={
 kind:'proc',ownedOnly:false,
 async identity(pid){
  const stat=await readStat(pid);
  if(!stat||!stat.start)return;
  const boot=(await readFile('/proc/sys/kernel/random/boot_id','utf8')).trim();
  return boot+':'+stat.start;
 },
 async members(pid){
  const members=new Map<number,string>();
  if(!await groupExists(pid))return members;
  for(const entry of await readdir('/proc'))if(/^\d+$/.test(entry)){
   const stat=await readStat(Number(entry));
   if(stat?.group===pid&&stat.start&&stat.state!=='Z'&&stat.state!=='X')members.set(Number(entry),stat.start);
  }
  return members;
 },
 async signal(pid,signal){signalGroup(pid,signal);}
};

/** Rows: pid, process group, start time and state, from the standard `ps` available on macOS and other POSIX hosts. */
export function parsePs(output:string){
 const rows:{pid:number;group:number;start:string;state:string}[]=[];
 for(const line of output.split('\n')){
  const m=/^\s*(\d+)\s+(\d+)\s+(\w{3}\s+\w{3}\s+\d+\s+\d\d:\d\d:\d\d\s+\d{4})\s+(\S+)/.exec(line);
  if(m)rows.push({pid:Number(m[1]),group:Number(m[2]),start:m[3]!.replace(/\s+/g,' '),state:m[4]!});
 }
 return rows;
}
// Fixed locale and time zone: `lstart` is part of the persisted identity and must not change with the host's clock settings.
const psTable=async()=>parsePs((await exec('ps',['-axo','pid=,pgid=,lstart=,stat='],{timeout:10000,maxBuffer:4*1024*1024,encoding:'utf8',env:{...process.env,LC_ALL:'C',TZ:'UTC'}})).stdout);
const ps:ProcessControl={
 kind:'ps',ownedOnly:false,
 async identity(pid){const row=(await psTable()).find(r=>r.pid===pid&&!r.state.startsWith('Z'));return row?'ps:'+row.start:undefined;},
 async members(pid){
  const members=new Map<number,string>();
  if(!await groupExists(pid))return members;
  for(const r of await psTable())if(r.group===pid&&!r.state.startsWith('Z'))members.set(r.pid,'ps:'+r.start);
  return members;
 },
 async signal(pid,signal){signalGroup(pid,signal);}
};

const system32=()=>(process.env.SystemRoot??process.env.SYSTEMROOT??'C:\\Windows')+'\\System32\\';
type WindowsTable=Map<number,{parent:number;created:string}>;
const queryWindowsTable=async():Promise<WindowsTable>=>{
 const script="$ErrorActionPreference='Stop';Get-CimInstance Win32_Process|ForEach-Object{if($_.CreationDate){'{0},{1},{2}' -f $_.ProcessId,$_.ParentProcessId,$_.CreationDate.ToUniversalTime().Ticks}}";
 const out=(await exec(system32()+'WindowsPowerShell\\v1.0\\powershell.exe',['-NoProfile','-NonInteractive','-Command',script],{timeout:20000,maxBuffer:8*1024*1024,encoding:'utf8',windowsHide:true})).stdout;
 const table:WindowsTable=new Map();
 for(const line of out.split(/\r?\n/)){const m=/^(\d+),(\d+),(\d+)$/.exec(line.trim());if(m)table.set(Number(m[1]),{parent:Number(m[2]),created:m[3]!});}
 // The engine itself must be listed; otherwise the table is unusable and absence of a process proves nothing.
 if(!table.has(process.pid))throw Error('Windows process table is unavailable');
 return table;
};
/**
 * One query at a time, shared by every supervised process. A caller that needs a table newer than its own request waits
 * for the query in flight and then shares a single follow-up query; periodic snapshots may reuse a recent result.
 */
let running:Promise<WindowsTable>|undefined,followUp:Promise<WindowsTable>|undefined,recent:{at:number;table:WindowsTable}|undefined;
function startQuery():Promise<WindowsTable>{
 const p:Promise<WindowsTable>=queryWindowsTable().then(table=>{recent={at:Date.now(),table};return table;}).finally(()=>{if(running===p)running=undefined;});
 running=p;return p;
}
const windowsTable=(maxAgeMs=0):Promise<WindowsTable>=>{
 if(maxAgeMs>0&&recent&&Date.now()-recent.at<=maxAgeMs)return Promise.resolve(recent.table);
 if(!running)return startQuery();
 if(maxAgeMs>0)return running; // a periodic snapshot only needs a recent table: join the query in flight
 return followUp??=running.then(()=>undefined,()=>undefined).then(()=>{followUp=undefined;return running??startQuery();});
};
const ticks=(ms:number)=>BigInt(Math.trunc(ms)+62135596800000)*10000n;
const bigger=(a:string,b:string)=>BigInt(a)>BigInt(b);
const windows:ProcessControl={
 kind:'windows',ownedOnly:true,
 async identity(pid){const row=(await windowsTable()).get(pid);return row?'win:'+row.created:undefined;},
 /**
  * Ownership is proven by recorded creation times: the launch root, its recorded descendants, and any process whose
  * parent chain starts at a verified member and which was created after that member. After the leader exits, orphaned
  * children (parent id still equal to the old leader id) are accepted only if created before the leader exit time,
  * so a process that reuses the id later is never owned.
  */
 async members(pid,known,until,maxAgeMs){
  const table=await windowsTable(maxAgeMs),members=new Map<number,string>(),queue:number[]=[];
  const rootIdentity=known?.[String(pid)];
  if(!rootIdentity)return members;
  const rootCreated=rootIdentity.slice(4);
  const add=(id:number)=>{const row=table.get(id);if(row&&!members.has(id)){members.set(id,'win:'+row.created);queue.push(id);}};
  const rootAlive=table.get(pid)?.created===rootCreated;
  if(rootAlive)add(pid);
  for(const [id,identity] of Object.entries(known??{}))if(table.get(Number(id))&&'win:'+table.get(Number(id))!.created===identity)add(Number(id));
  if(!rootAlive&&until)for(const [id,row] of table)if(row.parent===pid&&bigger(row.created,rootCreated)&&!bigger(row.created,until))add(id);
  while(queue.length){
   const parent=queue.shift()!,parentCreated=members.get(parent)!.slice(4);
   for(const [id,row] of table)if(row.parent===parent&&bigger(row.created,parentCreated))add(id);
  }
  return members;
 },
 async signal(_pid,_signal,members){
  // taskkill has no graceful stage for console processes; every owned member is forced down.
  for(const id of members.keys()){
   try{await exec(system32()+'taskkill.exe',['/PID',String(id),'/F'],{timeout:10000,windowsHide:true});}
   catch{/* already exited or access denied; settlement is verified by the next member query */}
  }
 }
};
export const windowsTicks=ticks;
let selected:Promise<{control?:ProcessControl;reason?:string}>|undefined;
async function select():Promise<{control?:ProcessControl;reason?:string}>{
 if(process.platform==='win32'){
  try{await windowsTable();return {control:windows};}
  catch{return {reason:'Windows process inspection (PowerShell/CIM) is unavailable; cannot prove process ownership'};}
 }
 try{await readFile('/proc/self/stat','utf8');return {control:proc};}catch{/* no procfs: use ps */}
 try{const rows=await psTable();if(rows.some(r=>r.pid===process.pid))return {control:ps};}catch{/* reported below */}
 return {reason:'No supported process ownership mechanism (procfs or ps) is available on this host'};
}
/** Real capability check. Only success is kept for the engine process; a failed check runs again on the next request. */
export function processControl(){
 return selected??=select().then(result=>{if(!result.control)selected=undefined;return result;});
}
export async function processControlCapability():Promise<ProcessControlCapability>{
 const {control,reason}=await processControl();
 return control?{available:true,kind:control.kind}:{available:false,reason};
}
