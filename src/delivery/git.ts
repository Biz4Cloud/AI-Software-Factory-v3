import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createHash} from 'node:crypto';
import {mkdir,mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import type {Domain,Attempt,Task} from '../domain/index.js';
import type {ProjectConfigStore,RepositoryConfig} from '../project/config.js';
import {Reservations,normalizePath} from '../engine/reservations.js';

const exec=promisify(execFile);
const now=()=>new Date().toISOString();
const literal='--literal-pathspecs';
const maxDiff=256*1024;
const lockWaits=[200,500,1000,2000];
const digest=(x:unknown)=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
type StatusEntry={path:string;status:string};
type Entry={path:string;before:string|null;after:string|null};
interface RepoObservation{repoId:string;head:string;branch:string;status:StatusEntry[];}
export interface AttemptObservation{attemptId:string;taskId:string;parentId:string;before?:RepoObservation[];after?:RepoObservation[];outsideChanges?:{repoId:string;path:string}[];at:string;endedAt?:string;}
interface Baseline{taskId:string;repos:{repoId:string;baseline:string;head:string}[];}
/** tree holds exactly the submitted change on top of head; records made before it was stored do not have it. */
/** outside names the entries that lie outside the planned write scope of the task; the reviewer decides on them. */
export interface CandidateRepo{repoId:string;baseline:string;head:string;branch:string;tree?:string;entries:Entry[];outside?:string[];}
export interface FileChange{path:string;change:'ADDED'|'MODIFIED'|'DELETED';added:number|null;removed:number|null;binary:boolean;}
export interface SubmittedChanges{taskId:string;submissionId?:string;available:boolean;reason?:string;repositories:{repoId:string;commit?:string;files:FileChange[]}[];}
export interface Candidate{submissionId:string;taskId:string;status:'READY'|'BLOCKED';digest?:string;repos:CandidateRepo[];dependencySubmissions:{id:string;submissionId?:string}[];reason?:string;at:string;}
export interface RepoDelivery{repoId:string;status:'PENDING'|'COMMITTED'|'PUSHED'|'BLOCKED'|'NO_CHANGES';headBefore?:string;tree?:string;commit?:string;remote?:string;branch?:string;reason?:string;stage?:'REF'|'INDEX'|'PUSH';}
export interface DeliveryResult{submissionId:string;taskId:string;candidateDigest:string;commitMessage:string;status:'PENDING'|'RUNNING'|'PASS'|'BLOCKED';repositories:RepoDelivery[];reason?:string;operation?:{repoId:string;stage:string;startedAt:string};at:string;}
/** Starts every message about files that cannot be assigned to the task and therefore not be reviewed with it. */
export const unexpectedPrefix='Files outside the approved scope were changed';
const split0=(s:string)=>s.split('\0').filter(Boolean);
const envBase=()=>{const env={...process.env,LC_ALL:'C',GIT_TERMINAL_PROMPT:'0',GIT_OPTIONAL_LOCKS:'0'} as NodeJS.ProcessEnv;for(const k of ['GIT_INDEX_FILE','GIT_DIR','GIT_WORK_TREE','GIT_COMMON_DIR','GIT_OBJECT_DIRECTORY','GIT_ALTERNATE_OBJECT_DIRECTORIES'])delete env[k];return env;};
function inScope(path:string,roots:string[]):boolean{const normalized=normalizePath(path);return roots.some(root=>{const r=normalizePath(root);return !r||normalized===r||normalized.startsWith(r+'/');});}

/** Git operations are asynchronous, and only explicit relevant paths enter alternate indexes. */
export class GitDelivery {
 private parentLocks=new Map<string,Promise<unknown>>();
 private repoLocks=new Map<string,Promise<unknown>>();
 private active=new Set<string>();
 constructor(readonly domain:Domain,readonly project:ProjectConfigStore,readonly reservations:Reservations,readonly dataHome:string){
  domain.db.exec(`CREATE TABLE IF NOT EXISTS git_observations(id TEXT PRIMARY KEY,body TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS git_baselines(id TEXT PRIMARY KEY,body TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS git_candidates(id TEXT PRIMARY KEY,body TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS git_deliveries(id TEXT PRIMARY KEY,body TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS git_kept_changes(repo_id TEXT NOT NULL,path TEXT NOT NULL,task_id TEXT NOT NULL,reason TEXT NOT NULL,at TEXT NOT NULL,PRIMARY KEY(repo_id,path));`);
 }
 private save(table:'git_observations'|'git_baselines'|'git_candidates'|'git_deliveries',id:string,value:unknown){this.domain.db.prepare('INSERT INTO '+table+' VALUES (?,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body').run(id,JSON.stringify(value));}
 private get<T>(table:'git_observations'|'git_baselines'|'git_candidates'|'git_deliveries',id:string):T|undefined{const r=this.domain.db.prepare('SELECT body FROM '+table+' WHERE id=?').get(id);return r?JSON.parse(String(r.body)):undefined;}
 private all<T>(table:'git_observations'|'git_deliveries'):T[]{return this.domain.db.prepare('SELECT body FROM '+table+' ORDER BY rowid').all().map(r=>JSON.parse(String(r.body)));}
 candidate(id:string){return this.get<Candidate>('git_candidates',id);}
 list(){return this.all<DeliveryResult>('git_deliveries');}
 observations(taskId?:string){return this.all<AttemptObservation>('git_observations').filter(o=>!taskId||o.taskId===taskId||o.parentId===taskId);}
 private async serial<T>(locks:Map<string,Promise<unknown>>,id:string,action:()=>Promise<T>):Promise<T>{
  const previous=locks.get(id)??Promise.resolve();
  const work=previous.catch(()=>{}).then(action);locks.set(id,work);
  try{return await work;}finally{if(locks.get(id)===work)locks.delete(id);}
 }
 /** `paths` go to the standard input: a long list does not fit on a Windows command line. */
 private async git(repo:RepositoryConfig,args:string[],index?:string,timeout=30000,paths?:string[]):Promise<string>{
  const env=envBase();if(index)env.GIT_INDEX_FILE=index;
  for(let tries=0;;tries++){
   try {
    const run=exec('git',[literal,...args,...(paths?['--pathspec-from-file=-','--pathspec-file-nul']:[])],{cwd:repo.path,env,timeout,maxBuffer:8*1024*1024,encoding:'utf8',windowsHide:true});
    if(paths){run.child.stdin?.on('error',()=>{/* Git can end before it has read everything */});run.child.stdin?.end(paths.join('\0'));}
    return (await run).stdout;
   }catch(e){
    const code=(e as NodeJS.ErrnoException).code,locked=/([\w./-]+\.lock)'?: File exists/.exec(String((e as {stderr?:unknown}).stderr??''))?.[1];
    // An editor or another Git program holds its lock for a moment only. Git changed nothing, so the same step can run again.
    if(locked&&tries<lockWaits.length){await new Promise(r=>setTimeout(r,lockWaits[tries]));continue;}
    throw Error('Git '+args[0]+' failed for '+repo.id+(locked?': another Git program is using the repository ('+locked.split('/').at(-1)+'). Try again when it has ended':' ('+String(code??'unknown')+')'));
   }
  }
 }
 /** For commands that take paths only as arguments. */
 private async listed(repo:RepositoryConfig,args:string[],paths:string[]):Promise<string[]>{
  const out:string[]=[];
  for(let at=0;at<paths.length;){
   const part:string[]=[];let size=0;
   while(at<paths.length&&(!part.length||size+paths[at]!.length<12000)){size+=paths[at]!.length+3;part.push(paths[at++]!);}
   out.push(...split0(await this.git(repo,[...args,'--',...part])));
  }
  return out;
 }
 private config(repoId:string){const repo=this.project.get().repositories.find(r=>r.id===repoId&&r.kind==='project');if(!repo)throw Error('Unknown project repository '+repoId);return repo;}
 private scoped(task:Task){return [...new Set(task.scope.writes.map(w=>w.repoId))].map(id=>({repo:this.config(id),roots:task.scope.writes.filter(w=>w.repoId===id).map(w=>w.path)}));}
 /** Git reports paths from its top folder, so a configured subfolder would never match its own changes. */
 private async head(repo:RepositoryConfig){
  const [prefix,commit]=(await this.git(repo,['rev-parse','--show-prefix','HEAD^{commit}'])).split('\n');
  if(prefix)throw Error('Repository '+repo.id+' is configured as the subfolder '+prefix+' of a Git repository; configure the top folder of the repository and limit the work with task paths');
  if(!commit)throw Error('Repository '+repo.id+' has no commit');
  return commit.trim();
 }
 private async branch(repo:RepositoryConfig){
  const b=(await this.git(repo,['symbolic-ref','--short','HEAD'])).trim();
  if(!repo.git.branch||b!==repo.git.branch)throw Error('Repository '+repo.id+' is not on its approved branch');
  return b;
 }
 private async status(repo:RepositoryConfig):Promise<StatusEntry[]>{
  const raw=await this.git(repo,['status','--porcelain=v1','-z','--untracked-files=all','--no-renames']);
  return split0(raw).map(line=>({status:line.slice(0,2),path:line.slice(3)}));
 }
 private async observe(task:Task,all=false):Promise<RepoObservation[]>{
  const repos=all?this.project.get().repositories.filter(r=>r.kind==='project'):this.scoped(task).map(x=>x.repo);
  return Promise.all(repos.map(async repo=>({repoId:repo.id,head:await this.head(repo),branch:await this.branch(repo),status:await this.status(repo)})));
 }
 private async approvedBaseline(repo:RepositoryConfig,head:string):Promise<string>{
  if(!/^[a-fA-F0-9]{40,64}$/.test(repo.baseline))throw Error('Repository '+repo.id+' requires immutable approved commit ID');
  const approved=(await this.git(repo,['rev-parse','--verify',repo.baseline+'^{commit}'])).trim();
  if(head===approved)return approved;
  const known=this.list().flatMap(d=>d.repositories).some(r=>r.repoId===repo.id&&r.commit===head&&['COMMITTED','PUSHED','BLOCKED'].includes(r.status));
  if(!known)throw Error('Repository HEAD is neither approved baseline nor recorded Factory delivery: '+repo.id);
  await this.git(repo,['merge-base','--is-ancestor',approved,head]);
  return approved;
 }
 async beforeAttempt(a:Attempt):Promise<AttemptObservation>{
  if(!a.taskId||!['implementation','assistance'].includes(a.kind))throw Error('Source observation requires implementation/assistance task');
  const task=this.domain.get<Task>('task',a.taskId),parent=task.parentId?this.domain.get<Task>('task',task.parentId):task;
  return this.serial(this.parentLocks,parent.id,async()=>{
   if(!this.get<Baseline>('git_baselines',parent.id)){
    const repos=await this.observe(parent);
    const approved=await Promise.all(repos.map(async r=>{
     const cfg=this.config(r.repoId),roots=this.scoped(parent).find(x=>x.repo.id===r.repoId)!.roots;
     if(r.status.some(s=>inScope(s.path,roots)))throw Error('Pre-existing changes in approved task scope; settle or explicitly include them before Factory starts: '+r.repoId);
     return {repoId:r.repoId,baseline:await this.approvedBaseline(cfg,r.head),head:r.head};
    }));
    this.save('git_baselines',parent.id,{taskId:parent.id,repos:approved} satisfies Baseline);
   }
   const before=await this.observe(task,true);
   const observation:AttemptObservation={attemptId:a.id,taskId:task.id,parentId:parent.id,before,at:now()};
   this.save('git_observations',a.id,observation);return observation;
  });
 }
 async afterAttempt(a:Attempt):Promise<AttemptObservation>{
  if(!a.taskId)throw Error('Task attempt required');
  const task=this.domain.get<Task>('task',a.taskId),parent=task.parentId??task.id;
  const prior=this.get<AttemptObservation>('git_observations',a.id);
  if(!prior)throw Error('Missing pre-attempt source observation');
  const after=await this.observe(task,true),outsideChanges:{repoId:string;path:string}[]=[];
  for(const r of after){
   const before=prior.before?.find(b=>b.repoId===r.repoId);
   const roots=this.scoped(task).find(x=>x.repo.id===r.repoId)?.roots??[];
   for(const e of r.status)if(!inScope(e.path,roots)&&!before?.status.some(b=>b.path===e.path&&b.status===e.status))outsideChanges.push({repoId:r.repoId,path:e.path});
  }
  const o={...prior,parentId:parent,after,outsideChanges,endedAt:now()};this.save('git_observations',a.id,o);return o;
 }
 /** Files that changed outside every approved scope during a run of this task and that are still changed. Work that ran at the same time explains its own files. */
 async unexpected(taskId:string):Promise<{repoId:string;path:string}[]>{
  const task=this.domain.get<Task>('task',taskId),found=new Map<string,{repoId:string;path:string}>();
  const tasks=this.domain.list<Task>('task').filter(t=>t.approved&&t.startedAt),kept=new Map(this.domain.db.prepare('SELECT repo_id,path,at FROM git_kept_changes').all().map(r=>[r.repo_id+' '+r.path,String(r.at)]));
  for(const o of this.observations(task.id))for(const x of o.outsideChanges??[]){
   const ended=o.endedAt??o.at,explained=tasks.some(t=>t.startedAt!<=ended&&(!['COMPLETED','CANCELLED'].includes(t.status)||(t.completedAt??t.cancelledAt??'')>=o.at)&&inScope(x.path,t.scope.writes.filter(w=>w.repoId===x.repoId).map(w=>w.path)));
   if(!explained&&!((kept.get(x.repoId+' '+x.path)??'')>=ended))found.set(x.repoId+' '+x.path,x);
  }
  if(!found.size)return [];
  const changed=new Set<string>();
  for(const id of new Set([...found.values()].map(x=>x.repoId))){
   const repo=this.project.get().repositories.find(r=>r.id===id&&r.kind==='project');
   if(repo)for(const e of await this.status(repo))changed.add(id+' '+e.path);
  }
  return [...found].filter(([key])=>changed.has(key)).map(([,x])=>x);
 }
 /** Splits these files: `own` belong to the change of this task and are reviewed with it. `unclear` stop it, because another task may have written them or the task has no reviewed change in that repository. */
 private async outside(taskId:string):Promise<{own:{repoId:string;path:string}[];unclear:{repoId:string;path:string}[]}>{
  const task=this.domain.get<Task>('task',taskId),family=task.parentId??task.id,repos=new Set(task.scope.writes.map(w=>w.repoId));
  const files=await this.unexpected(taskId),own:{repoId:string;path:string}[]=[],unclear:{repoId:string;path:string}[]=[];
  if(!files.length)return {own,unclear};
  const all=this.observations(),mine=all.filter(o=>o.taskId===taskId||o.parentId===taskId);
  const others=all.filter(o=>!mine.includes(o)&&(o.parentId!==family||!!task.parentId));
  for(const x of files){
   const same=(f:{repoId:string;path:string})=>f.repoId===x.repoId&&f.path===x.path;
   const runs=mine.filter(o=>o.outsideChanges?.some(same));
   // Another run is ruled out when the file had already changed before it started, or was still unchanged when it ended.
   const shared=others.some(o=>runs.some(r=>o.at<=(r.endedAt??r.at)&&(o.endedAt??'9')>=r.at)&&!o.before?.some(b=>b.repoId===x.repoId&&b.status.some(s=>s.path===x.path))&&(!o.endedAt||!!o.outsideChanges?.some(same)));
   (repos.has(x.repoId)&&!shared?own:unclear).push(x);
  }
  return {own,unclear};
 }
 /** Returns the files outside the planned scope that are reviewed as part of this task. */
 async expectOnlyApproved(taskId:string){
  const {own,unclear:files}=await this.outside(taskId);
  if(files.length)throw Error(unexpectedPrefix+': '+files.slice(0,10).map(f=>f.repoId+':'+f.path).join(', ')+(files.length>10?' and '+(files.length-10)+' more':''));
  return own;
 }
 /** Owner decision: the named files stay as they are and do not belong to this task. A later run that changes them is reported again. */
 async keepUnexpected(taskId:string,reason:unknown){
  if(typeof reason!=='string'||!reason.trim())throw Error('reason is required');
  const files=(await this.outside(taskId)).unclear,at=now();
  for(const f of files)this.domain.db.prepare('INSERT INTO git_kept_changes VALUES (?,?,?,?,?) ON CONFLICT(repo_id,path) DO UPDATE SET task_id=excluded.task_id,reason=excluded.reason,at=excluded.at').run(f.repoId,f.path,taskId,reason,at);
  return {taskId,kept:files};
 }
 /** Build index from HEAD and only exact changed paths (including deletion/untracked; no ignored directories). */
 private async tree(repo:RepositoryConfig,head:string,paths:string[]):Promise<{tree:string;entries:Entry[]}>{
  const root=join(this.dataHome,'git-indexes');await mkdir(root,{recursive:true,mode:0o700});
  const dir=await mkdtemp(join(root,'index-'));const index=join(dir,'index');
  try{
   await this.git(repo,['read-tree',head],index);
   if(paths.length)await this.git(repo,['add','-A'],index,120000,paths);
   const tree=(await this.git(repo,['write-tree'],index)).trim();
   // The raw tree difference names both sides of every changed path: ":mode mode object object status", then the path.
   const raw=split0(await this.git(repo,['diff-tree','--no-commit-id','--raw','--no-abbrev','--no-renames','-r','-z',head,tree]));
   const entry=(mode:string,object:string)=>/^0+$/.test(mode)?null:mode+' '+(mode==='160000'?'commit':'blob')+' '+object;
   const entries:Entry[]=[];
   for(let i=0;i+1<raw.length;i+=2){const [from,to,before,after]=raw[i]!.slice(1).split(' ');entries.push({path:raw[i+1]!,before:entry(from!,before!),after:entry(to!,after!)});}
   entries.sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0);
   return {tree,entries};
  }finally{await rm(dir,{recursive:true,force:true});}
 }
 private deps(t:Task){
  const parent=t.parentId?this.domain.get<Task>('task',t.parentId):undefined;
  return [...new Set([...t.dependencies,...(parent?.dependencies??[])])].sort().map(id=>{const dep=this.domain.get<Task>('task',id);if(dep.status!=='COMPLETED')throw Error('Dependency no longer accepted: '+id);return {id,submissionId:dep.submissionId};});
 }
 private candidateWrites(task:Task,c:Candidate){return [...task.scope.writes,...c.repos.flatMap(r=>(r.outside??[]).map(path=>({repoId:r.repoId,path})))];}
 private protect(owner:string,task:Task,writes=task.scope.writes){
  const conflicts=this.reservations.acquire({attemptId:owner,writes,resources:[]});
  if(conflicts.length)throw Error('Git evidence waiting for conflicting write reservation: '+conflicts[0]?.attemptId);
 }
 async capture(taskId:string,submissionId:string):Promise<Candidate>{
  const existing=this.candidate(submissionId);if(existing?.status==='READY')return existing;
  const task=this.domain.get<Task>('task',taskId),parent=task.parentId??task.id,owner='candidate:'+submissionId;
  if(task.status!=='IN_REVIEW'||task.submissionId!==submissionId)throw Error('Current submitted candidate required');
  const record:Candidate={submissionId,taskId,status:'BLOCKED',repos:[],dependencySubmissions:[],at:now()};
  try{
   const own=await this.expectOnlyApproved(taskId);
   this.protect(owner,task,[...task.scope.writes,...own]);
   const baseline=this.get<Baseline>('git_baselines',parent);
   if(task.scope.writes.length&&!baseline)throw Error('Pre-attempt approved source baseline missing');
   for(const {repo,roots} of this.scoped(task)){
    const head=await this.head(repo),branch=await this.branch(repo),b=baseline?.repos.find(x=>x.repoId===repo.id);
    if(!b)throw Error('Approved repository baseline missing: '+repo.id);
    await this.approvedBaseline(repo,head);
    const outside=own.filter(x=>x.repoId===repo.id).map(x=>x.path).sort();
    const entries=(await this.status(repo)).filter(s=>inScope(s.path,[...roots,...outside]));
    if(entries.some(e=>e.status[0]!==' '&&e.status[0]!=='?'))throw Error('Staged changes overlap candidate scope; settle staging before review: '+repo.id);
    const result=await this.tree(repo,head,entries.map(x=>x.path));
    record.repos.push({repoId:repo.id,baseline:b.baseline,head,branch,tree:result.tree,entries:result.entries,...(outside.length?{outside}:{})});
   }
   record.dependencySubmissions=this.deps(task);
   record.digest=digest({taskId,repos:record.repos.map(({repoId,baseline,branch,entries,outside})=>({repoId,baseline,branch,entries,outside})),prerequisites:record.dependencySubmissions});
   record.status='READY';
  }catch(e){record.reason=e instanceof Error?e.message:String(e);}
  finally{this.reservations.release(owner);this.save('git_candidates',submissionId,record);}
  return record;
 }
 private submitted(taskId:string):{submissionId?:string;repos:{cr:CandidateRepo;from:string;to?:string;commit?:string}[];reason?:string}{
  const {submissionId}=this.domain.get<Task>('task',taskId);
  if(!submissionId)return {repos:[],reason:'Nothing has been submitted yet'};
  const candidate=this.candidate(submissionId);
  if(!candidate||candidate.status!=='READY')return {submissionId,repos:[],reason:candidate?.reason??'No source change was captured for this submission'};
  const delivery=this.get<DeliveryResult>('git_deliveries',submissionId);
  return {submissionId,repos:candidate.repos.map(cr=>{
   const done=delivery?.repositories.find(r=>r.repoId===cr.repoId),commit=done&&['COMMITTED','PUSHED'].includes(done.status)?done.commit:undefined;
   return {cr,from:cr.tree?cr.head:done?.headBefore??cr.head,to:cr.tree??done?.tree,commit};
  })};
 }
 /** Owner view of the exact submitted change, from the recorded Git objects and not from the moving working copy. */
 async changes(taskId:string):Promise<SubmittedChanges>{
  const s=this.submitted(taskId),base={taskId,submissionId:s.submissionId};
  if(s.reason)return {...base,available:false,reason:s.reason,repositories:[]};
  try{
   const repositories=await Promise.all(s.repos.map(async({cr,from,to,commit})=>{
    if(!cr.entries.length)return {repoId:cr.repoId,commit,files:[]};
    if(!to)throw Error('This submission was recorded before line counts were available');
    const counts=new Map(split0(await this.git(this.config(cr.repoId),['diff-tree','-r','--numstat','-z','--no-renames','--no-ext-diff','--no-textconv',from,to])).map(row=>{
     const [added,removed]=row.split('\t',2);return [row.slice(added!.length+removed!.length+2),{added:added!,removed:removed!}] as const;}));
    return {repoId:cr.repoId,commit,files:cr.entries.map((e):FileChange=>{
     const n=counts.get(e.path),binary=n?.added==='-';
     return {path:e.path,change:!e.before?'ADDED':!e.after?'DELETED':'MODIFIED',added:n&&!binary?Number(n.added):null,removed:n&&!binary?Number(n.removed):null,binary};
    })};
   }));
   return {...base,available:true,repositories};
  }catch(e){return {...base,available:false,reason:e instanceof Error?e.message:String(e),repositories:[]};}
 }
 /** Unified diff of one submitted file; only files of the submission can be read. */
 async fileDiff(taskId:string,repoId:string,path:string):Promise<{taskId:string;submissionId?:string;repoId:string;path:string;diff:string;truncated:boolean}>{
  const s=this.submitted(taskId),found=s.repos.find(r=>r.cr.repoId===repoId&&r.cr.entries.some(e=>e.path===path));
  if(!found)throw Error(s.reason??'The file is not part of the submitted change');
  if(!found.to)throw Error('This submission was recorded before its change could be shown');
  const diff=await this.git(this.config(repoId),['diff-tree','-r','-p','--no-color','--no-renames','--no-ext-diff','--no-textconv',found.from,found.to,'--',path]);
  return {taskId,submissionId:s.submissionId,repoId,path,diff:diff.slice(0,maxDiff),truncated:diff.length>maxDiff};
 }
 /** Commits recorded for a delivered submission. */
 commits(submissionId:string){return (this.get<DeliveryResult>('git_deliveries',submissionId)?.repositories??[]).flatMap(r=>r.commit&&['COMMITTED','PUSHED'].includes(r.status)?[{repoId:r.repoId,commit:r.commit}]:[]);}
 private async currentEntries(repo:RepositoryConfig,head:string,roots:string[]){
  const source=(await this.status(repo)).filter(e=>inScope(e.path,roots));
  if(source.some(e=>e.status[0]!==' '&&e.status[0]!=='?'))throw Error('Staged changes overlap reviewed paths: '+repo.id);
  return this.tree(repo,head,source.map(e=>e.path));
 }
 async verifyCandidate(taskId:string,submissionId:string):Promise<void>{
  const task=this.domain.get<Task>('task',taskId),c=this.candidate(submissionId),owner='candidate:'+submissionId;
  if(task.status!=='IN_REVIEW'||task.submissionId!==submissionId||!c||c.status!=='READY')throw Error('Current captured candidate required');
  this.protect(owner,task,this.candidateWrites(task,c));
  try{
   if(JSON.stringify(this.deps(task))!==JSON.stringify(c.dependencySubmissions))throw Error('Relevant prerequisite submission changed; candidate stale');
   for(const cr of c.repos){
    const repo=this.config(cr.repoId),head=await this.head(repo),branch=await this.branch(repo);
    await this.approvedBaseline(repo,head);
    const current=await this.currentEntries(repo,head,[...this.scoped(task).find(x=>x.repo.id===repo.id)!.roots,...(cr.outside??[])]);
    if(branch!==cr.branch||JSON.stringify(current.entries)!==JSON.stringify(cr.entries))throw Error('Reviewed candidate stale in '+repo.id+'; re-review affected changes');
   }
  }finally{this.reservations.release(owner);}
 }
 private authorize(task:Task,candidate:Candidate,approval:{candidateDigest:string;commitMessage:string}){
  if(task.status!=='IN_REVIEW'||task.submissionId!==candidate.submissionId||candidate.status!=='READY'||candidate.digest!==approval.candidateDigest)throw Error('Current exact reviewed candidate required');
  if(!approval.commitMessage.trim()||approval.commitMessage.includes('\0'))throw Error('Reviewed commit message required');
  const review=(this.domain.execute('review.list',{taskId:task.id}) as Record<string,unknown>[]).filter(r=>r.submissionId===candidate.submissionId).at(-1);
  if(!review||review.result!=='PASS'||review.candidateDigest!==candidate.digest||review.commitMessage!==approval.commitMessage)throw Error('Independent approved candidate digest and exact message required');
  const checks=(this.domain.execute('check.list',{taskId:task.id}) as Record<string,unknown>[]).filter(r=>r.submissionId===candidate.submissionId);
  if(task.acceptanceCriteria.some(c=>checks.filter(k=>k.criterionId===c.id).at(-1)?.result!=='PASS'))throw Error('Required pre-delivery checks pending');
  if(task.humanAcceptance&&task.ownerAcceptedSubmissionId!==candidate.submissionId)throw Error('Owner acceptance pending');
  if(JSON.stringify(this.deps(task))!==JSON.stringify(candidate.dependencySubmissions))throw Error('Relevant prerequisite submission changed; candidate stale');
  if((this.domain.execute('decision.list',{workflowId:task.workflowId}) as Record<string,unknown>[]).some(r=>r.status==='PENDING'&&(r.taskId?(r.taskId===task.id||r.taskId===task.parentId):!r.phaseId||r.phaseId===task.phaseId)))throw Error('Applicable owner decision pending');
 }
 async deliver(taskId:string,submissionId:string,approval:{candidateDigest:string;commitMessage:string}):Promise<DeliveryResult>{
  const task=this.domain.get<Task>('task',taskId),candidate=this.candidate(submissionId);
  if(!candidate||task.parentId)throw Error('Current top-level candidate required for Git delivery');
  this.authorize(task,candidate,approval);
  const prior=this.get<DeliveryResult>('git_deliveries',submissionId);
  if(prior?.status==='PASS')return prior;
  if(prior&&(prior.candidateDigest!==approval.candidateDigest||prior.commitMessage!==approval.commitMessage))throw Error('Existing delivery intent differs from review');
  if(this.active.has(submissionId))throw Error('Delivery already running');
  const record:DeliveryResult=prior??{submissionId,taskId,candidateDigest:approval.candidateDigest,commitMessage:approval.commitMessage,status:'PENDING',repositories:candidate.repos.map(r=>({repoId:r.repoId,status:'PENDING'})),at:now()};
  const owner='delivery:'+submissionId;
  this.active.add(submissionId);
  try{
   // Protect all approved writes while recomputing file set, including newly added paths.
   this.protect(owner,task,this.candidateWrites(task,candidate));
   record.status='RUNNING';delete record.reason;this.save('git_deliveries',submissionId,record);
   for(const cr of candidate.repos){
    const rr=record.repositories.find(r=>r.repoId===cr.repoId)!;
    await this.serial(this.repoLocks,cr.repoId,async()=>this.deliverRepo(record,rr,cr,task,candidate,approval));
   }
   record.status='PASS';
  }catch(e){record.status='BLOCKED';record.reason=e instanceof Error?e.message:String(e);}
  finally{this.active.delete(submissionId);if(!record.operation)this.reservations.release(owner);this.save('git_deliveries',submissionId,record);}
  return record;
 }
 private async operation(record:DeliveryResult,repo:RepositoryConfig,stage:string,args:string[],timeout=30000,paths?:string[]){
  // Persist uncertainty BEFORE mutation. A crash keeps the reservation for explicit recovery.
  record.operation={repoId:repo.id,stage,startedAt:now()};this.save('git_deliveries',record.submissionId,record);
  const result=await this.git(repo,args,undefined,timeout,paths);delete record.operation;this.save('git_deliveries',record.submissionId,record);return result;
 }
 private async remoteHead(repo:RepositoryConfig,branch:string){
  const result=(await this.git(repo,['ls-remote','--heads','--',repo.git.remote,'refs/heads/'+branch],undefined,120000)).trim();
  return result?result.split(/\s/)[0]:undefined;
 }
 private async deliverRepo(record:DeliveryResult,rr:RepoDelivery,cr:CandidateRepo,task:Task,candidate:Candidate,approval:{candidateDigest:string;commitMessage:string}){
  if(['PUSHED','NO_CHANGES'].includes(rr.status)||rr.status==='COMMITTED'&&!rr.stage)return;
  const repo=this.config(cr.repoId),branch=await this.branch(repo),head=await this.head(repo);
  this.authorize(this.domain.get<Task>('task',task.id),candidate,approval);
  if(repo.git.autoPush&&(!repo.git.remote||repo.git.remote.startsWith('-')))throw Error('Approved remote required before delivery');
  if(repo.git.autoPush&&repo.git.pushTriggersProduction&&cr.entries.length)throw Error('Automatic push triggers production; explicit release and target authorization required');
  if(branch!==cr.branch||rr.commit&&(rr.branch!==branch||rr.remote!==repo.git.remote))throw Error('Approved delivery target changed; inspect before retry');
  const roots=[...this.scoped(task).find(x=>x.repo.id===repo.id)!.roots,...(cr.outside??[])];
  if(!rr.commit||head===rr.headBefore){
   await this.approvedBaseline(repo,head);
   const current=await this.currentEntries(repo,head,roots);
   if(JSON.stringify(current.entries)!==JSON.stringify(cr.entries))throw Error('Reviewed candidate stale in '+repo.id+'; re-review affected changes');
   if(!cr.entries.length){rr.status='NO_CHANGES';this.save('git_deliveries',record.submissionId,record);return;}
   if(!rr.commit){
    const commit=(await this.git(repo,['commit-tree',current.tree,'-p',head,'-m',approval.commitMessage])).trim();
    rr.headBefore=head;rr.tree=current.tree;rr.commit=commit;rr.branch=branch;rr.remote=repo.git.remote;rr.stage='REF';this.save('git_deliveries',record.submissionId,record);
   }else if(rr.tree!==current.tree)throw Error('Stored commit tree differs from current reviewed candidate');
   await this.operation(record,repo,'REF',['update-ref','refs/heads/'+branch,rr.commit!,head]);
  }else if(head!==rr.commit){
   // A later delivery may have been committed on top while this one waited to finish.
   if(rr.stage!=='PUSH'&&rr.stage!=='INDEX')throw Error('Recorded commit and current branch diverged; inspect before retry');
   await this.git(repo,['merge-base','--is-ancestor',rr.commit,head]);
  }
  rr.status='COMMITTED';if(rr.stage!=='PUSH')rr.stage='INDEX';this.save('git_deliveries',record.submissionId,record);
  // Compare exact committed tree; reset only reviewed paths in real index to new HEAD, preserving other staging.
  const actualTree=(await this.git(repo,['rev-parse','--verify',rr.commit!+'^{tree}'])).trim();
  if(actualTree!==rr.tree)throw Error('Recorded commit tree mismatch');
  if(rr.stage==='INDEX'){
   const paths=cr.entries.map(e=>e.path);
   // On a retry the branch can be further: its own version of a path is then the right one.
   const top=await this.head(repo),newer=new Map(top===rr.commit?[]:(await this.listed(repo,['ls-tree','-z','-r',top],paths)).map(row=>{const tab=row.indexOf('\t');return [row.slice(tab+1),row.slice(0,tab)] as const;}));
   const index=new Map((await this.listed(repo,['ls-files','--stage','-z'],paths)).map(line=>{const tab=line.indexOf('\t');const [mode,oid,stage]=line.slice(0,tab).split(' ');if(stage!=='0')throw Error('Unmerged reviewed index entry');return [line.slice(tab+1),mode+' blob '+oid];}));
   for(const e of cr.entries){const current=index.get(e.path)??null;if(current!==e.before&&current!==e.after&&(top===rr.commit||current!==(newer.get(e.path)??null)))throw Error('Reviewed path staging changed during delivery; inspect before retry: '+e.path);}
   await this.operation(record,repo,'INDEX',['reset','-q',top],30000,paths);
  }
  if(!repo.git.autoPush){delete rr.stage;delete record.operation;this.save('git_deliveries',record.submissionId,record);return;}
  rr.stage='PUSH';this.save('git_deliveries',record.submissionId,record);
  const remote=await this.remoteHead(repo,branch);
  if(remote!==rr.commit){
   try{await this.operation(record,repo,'PUSH',['push','--',repo.git.remote,rr.commit!+':refs/heads/'+branch],120000);}
   catch(e){if(await this.remoteHead(repo,branch)!==rr.commit)throw e;}
  }
  if(await this.remoteHead(repo,branch)!==rr.commit)throw Error('Remote branch does not confirm reviewed commit');
  rr.status='PUSHED';delete rr.stage;delete record.operation;this.save('git_deliveries',record.submissionId,record);
 }
 /** Crash recovery: read-only/alternate-index captures cannot leave a workspace writer. Interrupted mutation intent remains protected. */
 reconcileReservations(){
  const blockers:string[]=[];
  for(const r of this.reservations.list()){
   if(r.attemptId.startsWith('candidate:'))this.reservations.release(r.attemptId);
   else if(r.attemptId.startsWith('delivery:')){
    const id=r.attemptId.slice('delivery:'.length),d=this.get<DeliveryResult>('git_deliveries',id);
    if(d?.operation){d.status='BLOCKED';d.reason='Interrupted Git mutation; inspect actual ref/remote state before retry';this.save('git_deliveries',id,d);blockers.push(id);}
    else this.reservations.release(r.attemptId);
   }
  }
  return blockers;
 }
}
