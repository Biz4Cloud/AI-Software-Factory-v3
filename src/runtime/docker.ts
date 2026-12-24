import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';
import { mkdir,mkdtemp,writeFile,rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { Attempt,Task,Workflow } from '../domain/index.js';
import type { ProjectConfigStore,ProjectConfig } from '../project/config.js';
import type { TaskMcp } from '../mcp/task.js';
import type { Scheduler } from '../engine/scheduler.js';
import { ProcessSupervisor,type ManagedProcess,type ProcessResult } from './process.js';
import { selectEnvironment } from './host.js';
import { bridgeEndpoint } from '../project/services.js';

const exec=promisify(execFile);
const text=(x:unknown)=>typeof x==='string'?x:undefined;
const object=(x:unknown):Record<string,unknown>=>x&&typeof x==='object'&&!Array.isArray(x)?x as Record<string,unknown>:{};
const now=()=>new Date().toISOString();
const ownershipKey='io.ai-software-factory.instance',attemptKey='io.ai-software-factory.attempt';
export type WorkerRoute='host-network'|'bridge';
export interface DockerProbe{available:boolean;reason?:string;version?:string;image?:string;imageId?:string;endpoint?:string;route?:WorkerRoute;mcpUrl?:string;passUser?:boolean;autocrlf?:string;}
export interface DockerOptions{dataHome:string;mcpUrl:string;executable?:string;}
/** Local daemon endpoints only: a Unix socket or a Windows named pipe. Remote daemons are out of scope. */
export const isLocalEndpoint=(endpoint:string)=>/^unix:\/\/\//.test(endpoint)||/^npipe:\/\/\/\/\.\/pipe\//.test(endpoint);
/** Route candidates in preference order; the first that reaches the Factory MCP endpoint is used. */
export function routeCandidates(mcpUrl:string):{route:WorkerRoute;url:string;network:string[]}[]{
 const port=new URL(mcpUrl).port;
 return [{route:'host-network',url:mcpUrl,network:['--network','host']},{route:'bridge',url:'http://host.docker.internal:'+port+'/mcp',network:['--add-host','host.docker.internal:host-gateway']}];
}
/** The unauthenticated answer of the Factory MCP endpoint; any other listener or proxy page is not accepted. */
export const isFactoryMcpRejection=(status:number,body:string)=>status===401&&/Invalid or expired attempt credential/.test(body);
/** Host-wide (global, then system) line-ending setting; repository-local settings travel with the mounted repository. */
async function hostAutocrlf():Promise<string|undefined>{
 for(const scope of ['--global','--system']){
  const value=await exec('git',['config',scope,'--includes','--get','core.autocrlf'],{timeout:5000,encoding:'utf8',windowsHide:true}).then(r=>r.stdout.trim().toLowerCase(),()=>'');
  if(['true','input','false'].includes(value))return value;
 }
 return undefined;
}
/** Written as the worker's global Git configuration (HOME), so a repository's own setting keeps precedence. A resumed session keeps its file. */
export async function writeWorkerGitConfig(home:string,autocrlf:string){
 await writeFile(join(home,'.gitconfig'),'[core]\n\tautocrlf = '+autocrlf+'\n',{mode:0o600,flag:'wx'}).catch(e=>{if((e as NodeJS.ErrnoException).code!=='EEXIST')throw e;});
}
export interface DockerLaunchOptions{resume?:string;context?:unknown;credentials?:Record<string,string>;}
export interface WorkerMount{source:string;target:string;readOnly:boolean;}
export interface WorkerLayout{repositories:{id:string;path:string;kind:string;baseline:string}[];mounts:WorkerMount[];cwd:string;}
export interface ContainerRecord{
 attemptId:string;name:string;owner:string;imageId:string;endpoint:string;state:'CREATING'|'CREATED'|'RUNNING'|'EXITED'|'BLOCKED';
 requestedAt:string;containerId?:string;startedAt?:string;endedAt?:string;reason?:string;sessionDir:string;configDir:string;metadata:unknown;outcome?:ProcessResult['outcome'];
}
type Inspect={id:string;labels:Record<string,string>;running:boolean;status:string};
const dockerKeys=new Set(['PATH','HOME','USER','LOGNAME','SHELL','XDG_RUNTIME_DIR','DOCKER_CONFIG','DOCKER_CONTEXT','DOCKER_HOST','HTTP_PROXY','HTTPS_PROXY','NO_PROXY','http_proxy','https_proxy','no_proxy','SSL_CERT_FILE','SSL_CERT_DIR']);
const dockerWindowsKeys=new Set(['PATH','PATHEXT','USERPROFILE','APPDATA','LOCALAPPDATA','PROGRAMDATA','PROGRAMFILES','SYSTEMROOT','SYSTEMDRIVE','WINDIR','COMSPEC','TEMP','TMP','DOCKER_CONFIG','DOCKER_CONTEXT','DOCKER_HOST','HTTP_PROXY','HTTPS_PROXY','NO_PROXY','SSL_CERT_FILE','SSL_CERT_DIR']);
function dockerEnvironment():NodeJS.ProcessEnv{
 return process.platform==='win32'?selectEnvironment(process.env,dockerWindowsKeys,true):selectEnvironment(process.env,dockerKeys,false);
}
function bind(m:WorkerMount):string{
 if(/[\r\n,]/.test(m.source)||/[\r\n,]/.test(m.target))throw Error('Docker bind mount path contains unsupported comma/newline');
 return 'type=bind,source='+m.source+',target='+m.target+(m.readOnly?',readonly':'');
}
/** Deterministic paths by repository identity, independent of host paths. */
export function workerLayout(config:ProjectConfig,sourceWritable:boolean):WorkerLayout{
 const repositories=config.repositories.map(r=>({id:r.id,path:'/workspace/'+r.id,kind:r.kind,baseline:r.baseline}));
 const cwd=repositories.find(r=>r.kind==='project')?.path;
 if(!cwd)throw Error('Project repository required');
 return {repositories,cwd,mounts:config.repositories.map((r,i)=>({source:r.path,target:repositories[i]!.path,readOnly:r.kind==='reference'||!sourceWritable}))};
}
/** Supervisor selects only explicit continuation-yield requests; actual writer settlement remains engine-owned. */
export function assistanceYields(scheduler:Scheduler):string[]{
 const attempts=scheduler.domain.list<Attempt>('attempt'),result=new Set<string>();
 for(const helper of attempts.filter(a=>a.kind==='assistance'&&a.status==='QUEUED'&&a.requesterAttemptId)){
  const requester=attempts.find(a=>a.id===helper.requesterAttemptId&&a.status==='RUNNING');
  if(!requester)continue;
  const reports=scheduler.reports(requester.id);
  if(!reports.some(r=>r.action==='report_continuation'&&r.createdAt>=helper.createdAt))continue;
  const reasons=scheduler.waiting(helper);
  if(reasons.length&&reasons.every(r=>r.code==='CAPACITY'||(r.code==='RESOURCE_CONFLICT'&&r.detail?.startsWith(requester.id+':'))))result.add(requester.id);
 }
 return [...result];
}

export class DockerWorkerRunner {
 private executable:string;private capability?:DockerProbe;private probing?:Promise<DockerProbe>;
 private owner:string;private db;
 private active=new Map<string,ManagedProcess>();
 private cleaning=new Map<string,Promise<{settled:boolean;reason?:string}>>();
 constructor(readonly supervisor:ProcessSupervisor,readonly project:ProjectConfigStore,readonly mcp:TaskMcp,readonly options:DockerOptions){
  this.executable=options.executable??'docker';this.db=mcp.scheduler.domain.db;
  this.db.exec(`CREATE TABLE IF NOT EXISTS docker_instance(singleton INTEGER PRIMARY KEY CHECK(singleton=1),id TEXT NOT NULL);
   CREATE TABLE IF NOT EXISTS docker_attempts(id TEXT PRIMARY KEY,body TEXT NOT NULL);`);
  this.db.prepare('INSERT OR IGNORE INTO docker_instance VALUES (1,?)').run(randomUUID());
  this.owner=String(this.db.prepare('SELECT id FROM docker_instance WHERE singleton=1').get()?.id);
 }
 private save(r:ContainerRecord){this.db.prepare('INSERT INTO docker_attempts VALUES (?,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body').run(r.attemptId,JSON.stringify(r));}
 list():ContainerRecord[]{return this.db.prepare('SELECT body FROM docker_attempts ORDER BY rowid').all().map(r=>JSON.parse(String(r.body)));}
 get(id:string):ContainerRecord|undefined{const r=this.db.prepare('SELECT body FROM docker_attempts WHERE id=?').get(id);return r?JSON.parse(String(r.body)):undefined;}
 /** Workers whose end could not be confirmed because Docker did not answer. */
 unconfirmed(){return this.list().some(r=>r.state==='BLOCKED'&&!this.active.has(r.attemptId));}
 owns(id:string){return !!this.get(id);}
 status():DockerProbe{return this.capability??{available:false,reason:'Docker capability probe not yet performed'};}
 private async docker(args:string[],endpoint?:string,extraEnv:NodeJS.ProcessEnv={},timeout=10000){
  const env={...dockerEnvironment(),...extraEnv};
  if(endpoint){delete env.DOCKER_CONTEXT;delete env.DOCKER_HOST;}
  return (await exec(this.executable,[...(endpoint?['--host',endpoint]:[]),...args],{timeout,maxBuffer:1024*1024,encoding:'utf8',env,windowsHide:true})).stdout.trim();
 }
 async probe():Promise<DockerProbe>{
  if(this.probing)return this.probing;
  this.probing=this.detect();try{this.capability=await this.probing;return this.capability;}finally{this.probing=undefined;}
 }
 private async detect():Promise<DockerProbe>{
  const image=this.project.get().execution.workerImage;
  let version:string|undefined,endpoint:string|undefined;
  try{
   version=await this.docker(['--version']);
   if(process.env.DOCKER_HOST&&!process.env.DOCKER_CONTEXT)endpoint=process.env.DOCKER_HOST;
   else endpoint=JSON.parse(await this.docker(['context','inspect','--format','{{json .Endpoints.docker.Host}}'])) as string;
   if(!endpoint||!isLocalEndpoint(endpoint))return {available:false,version,image,endpoint,reason:'Docker daemon is not a local Unix socket or Windows named pipe; remote daemons are not supported'};
   const os=await this.docker(['info','--format','{{.OSType}}'],endpoint);
   if(os!=='linux')return {available:false,version,image,endpoint,reason:'Docker daemon does not run Linux containers'};
   if(!image)return {available:false,version,image,endpoint,reason:'Configure a prepared worker image'};
   let imageId:string;
   try{imageId=await this.docker(['image','inspect','--format','{{.Id}}',image],endpoint);}
   catch{return {available:false,version,image,endpoint,reason:'Prepared worker image not available locally; Factory does not pull or provision it'};}
   if(!/^sha256:[a-f0-9]{64}$/.test(imageId))return {available:false,version,image,endpoint,reason:'Could not identify prepared worker image'};
   const route=await this.findRoute(endpoint,imageId);
   if(!route.ok)return {available:false,version,image,endpoint,imageId,reason:route.reason};
   // The daemon owner is the host user only on a native Linux engine; Desktop engines map file ownership themselves.
   const passUser=process.getuid!==undefined&&process.platform==='linux'&&!/docker desktop/i.test(await this.docker(['info','--format','{{.OperatingSystem}}'],endpoint));
   // Bind-mounted working copies keep the host's line-ending conversion; the container's git must see the same view.
   const autocrlf=await hostAutocrlf();
   return {available:true,version,image,imageId,endpoint,route:route.route,mcpUrl:route.url,passUser,autocrlf};
  }catch(e){return {available:false,version,image,endpoint,reason:(e as NodeJS.ErrnoException).code==='ENOENT'?'Docker executable not found on PATH':'Local Docker capability probe failed'};}
 }
 /** One-off container from the worker image asks the engine's own /mcp endpoint; only the Factory rejection proves the route. */
 private async findRoute(endpoint:string,imageId:string):Promise<{ok:true;route:WorkerRoute;url:string}|{ok:false;reason:string}>{
  const script="fetch(process.argv[1],{method:'POST',headers:{'content-type':'application/json'},body:'{}',signal:AbortSignal.timeout(5000)}).then(async r=>console.log(r.status+' '+(await r.text()).slice(0,300))).catch(()=>console.log('0 unreachable'))";
  for(const c of routeCandidates(this.options.mcpUrl)){
   try{
    const out=await this.docker(['run','--rm','--pull','never',...c.network,'--entrypoint','node',imageId,'-e',script,c.url],endpoint,{},30000);
    const m=/^(\d+) ([\s\S]*)$/.exec(out.trim());
    if(m&&isFactoryMcpRejection(Number(m[1]),m[2]!))return {ok:true,route:c.route,url:c.url};
   }catch{/* try next candidate */}
  }
  return {ok:false,reason:'Worker containers cannot reach the Factory Task MCP endpoint (tried host network and host.docker.internal)'};
 }
 private async inspect(r:ContainerRecord):Promise<Inspect|undefined>{
  // Successful daemon query distinguishes absence from daemon error; inspect only labels/state, never environment.
  const filters=r.containerId?['--filter','id='+r.containerId]:['--filter','label='+ownershipKey+'='+r.owner,'--filter','label='+attemptKey+'='+r.attemptId];
  const ids=(await this.docker(['container','ls','-a','--no-trunc',...filters,'--format','{{.ID}}'],r.endpoint)).split('\n').filter(Boolean);
  if(!ids.length)return;
  if(ids.length!==1)throw Error('Container identity ambiguous');
  const raw=await this.docker(['container','inspect','--format','{{json .Id}}{{println}}{{json .Config.Labels}}{{println}}{{json .State}}',ids[0]!],r.endpoint);
  // JSON never holds a raw line break, whatever the labels of the image contain.
  const [id,labels,state]=raw.split(/\r?\n/);
  if(!id||!labels||!state)throw Error('Container inspect returned unexpected shape');
  const identity=JSON.parse(id) as string, tags=JSON.parse(labels) as Record<string,string>,s=object(JSON.parse(state));
  if(tags?.[ownershipKey]!==r.owner||tags?.[attemptKey]!==r.attemptId||r.containerId&&r.containerId!==identity)throw Error('Container ownership mismatch; refusing stop/remove');
  return {id:identity,labels:tags,running:s.Running===true,status:String(s.Status??'unknown')};
 }
 private cleanup(r:ContainerRecord):Promise<{settled:boolean;reason?:string}>{
  const inProgress=this.cleaning.get(r.attemptId);if(inProgress)return inProgress;
  const work=this.cleanupOwned(r).finally(()=>this.cleaning.delete(r.attemptId));this.cleaning.set(r.attemptId,work);return work;
 }
 private async cleanupOwned(r:ContainerRecord):Promise<{settled:boolean;reason?:string}>{
  try{
   const c=await this.inspect(r);
   if(c){
    if(c.running||c.status==='restarting'||c.status==='paused'){
     await this.docker(['container','stop','-t','5',c.id],r.endpoint,{},15000);
     const stopped=await this.inspect(r);
     if(stopped?.running||stopped?.status==='restarting'||stopped?.status==='paused')throw Error('Container still active');
    }
    const found=await this.inspect(r);if(found)await this.docker(['container','rm',found.id],r.endpoint);
    if(await this.inspect(r))throw Error('Container removal not confirmed');
   }
   return {settled:true};
  }catch(e){return {settled:false,reason:e instanceof Error&&e.message.includes('ownership mismatch')?'Container ownership mismatch; refusing stop/remove':'Docker could not confirm owned container stopped and removed'};}
 }
 async launch(a:Attempt,launch:DockerLaunchOptions={}):Promise<ManagedProcess>{
  let cap=this.status();if(cap.image!==this.project.get().execution.workerImage)cap=await this.probe();
  if(!cap.available||!cap.endpoint||!cap.imageId)throw Error(cap.reason??'Docker unavailable');
  if(a.status!=='RUNNING'||this.owns(a.id))throw Error('Worker attempt not admitted or already has container identity');
  const profile=this.project.snapshotProfile(a.profileId);
  if(profile.executionContext!=='container'||['planning','coordination'].includes(a.kind))throw Error('Attempt not assigned to Docker context');
  const d=this.mcp.scheduler.domain,config=this.project.get(),task=a.taskId?d.get<Task>('task',a.taskId):undefined,w=d.get<Workflow>('workflow',a.workflowId);
  const writable=['implementation','assistance'].includes(a.kind)&&['development','devops'].includes(profile.role);
  const layout=workerLayout(config,writable);
  const preview=this.project.preview(profile.id,task?{taskId:task.id,title:task.title,description:task.description,references:task.references,attemptId:a.id}:{attemptId:a.id});
  const intent=this.mcp.scheduler.intent(a),continuation=intent.continuation;
  const workflow={id:w.id,type:w.type,title:w.title,description:w.description};
  const input={protocol:{attemptId:a.id,workflowId:a.workflowId,taskId:a.taskId,kind:a.kind,instructions:'Read assigned work using factory-task MCP. Repository paths inside worker are in project.repositories below; MCP may show host paths, use /workspace/<repoId>. Service endpoints in project.services below are the addresses reachable from this worker; MCP may show host addresses. Record structured results there.'},
   project:{id:config.id,name:config.name,repositories:layout.repositories,services:cap.route==='bridge'?config.services.map(s=>({...s,endpoint:bridgeEndpoint(s.endpoint)})):config.services,language:config.language,environment:config.execution.environment},
   workflow,task,intent,skills:preview.skills,context:launch.context??continuation??intent.context};
  const materialTask=task?Object.fromEntries(Object.entries(task).filter(([key])=>!['status','approved','startedAt','completedAt','submissionId','ownerAcceptedSubmissionId','createdAt','updatedAt'].includes(key))):undefined;
  const resumeIdentity=JSON.stringify({profile,workflow,task:materialTask,repositories:config.repositories,services:config.services,language:config.language,environment:config.execution.environment,policy:config.policy,imageId:cap.imageId});
  let resumeRef:string|undefined,configDir:string|undefined;
  if(launch.resume){
   const prior=this.get(launch.resume),process=this.supervisor.get(launch.resume);
   if(prior?.state==='EXITED'&&object(prior.metadata).resumeIdentity===resumeIdentity&&process?.providerSessionRef&&!this.list().some(r=>r.state!=='EXITED'&&r.configDir===prior.configDir)){
    resumeRef=process.providerSessionRef;configDir=prior.configDir;
   }else if(launch.context===undefined&&continuation===undefined)throw Error('Worker conversation not safely resumable; provide focused continuation context');
  }
  const sessionRoot=join(this.options.dataHome,'worker-sessions');await mkdir(sessionRoot,{recursive:true,mode:0o700});
  const sessionDir=await mkdtemp(join(sessionRoot,'attempt-'));if(!configDir){configDir=join(sessionDir,'state');await mkdir(configDir,{mode:0o700});}
  const secretsDir=join(sessionDir,'input');await mkdir(secretsDir,{mode:0o700});
  const cacheDir=join(this.options.dataHome,'worker-cache');await mkdir(cacheDir,{recursive:true,mode:0o700});
  const r:ContainerRecord={attemptId:a.id,name:'factory-'+randomUUID(),owner:this.owner,imageId:cap.imageId,endpoint:cap.endpoint,state:'CREATING',requestedAt:now(),sessionDir,configDir,metadata:{profile,input,resumeIdentity,resumeRef,image:cap.image}};
  const deadlineMs=Math.min(profile.limits.deadlineMs,config.execution.deadlineMs);
  let token:string|undefined;
  try{
   token=this.mcp.issueCredential(a.id,deadlineMs+30000);
   // Claude Code otherwise defers MCP tools: a run that does not search for them ends without submitting its result.
   await writeFile(join(secretsDir,'mcp.json'),JSON.stringify({mcpServers:{'factory-task':{type:'http',alwaysLoad:true,url:cap.mcpUrl??this.options.mcpUrl,headers:{Authorization:'Bearer '+token}}}}),{mode:0o600,flag:'wx'});
   await writeFile(join(secretsDir,'system.txt'),profile.systemPrompt,{mode:0o600,flag:'wx'});
   const mounts=[...layout.mounts,{source:cacheDir,target:'/factory/cache',readOnly:false},{source:configDir,target:'/factory/state',readOnly:false},{source:secretsDir,target:'/factory/input',readOnly:true}];
   const args=['container','create','--pull','never','--name',r.name,'--label',ownershipKey+'='+r.owner,'--label',attemptKey+'='+a.id,...(cap.route==='bridge'?routeCandidates(this.options.mcpUrl)[1]!.network:['--network','host']),'--init','--interactive','--workdir',layout.cwd,'--entrypoint','claude'];
   // Native Linux: host source mounts use the owner's ordinary UID/GID; no recursive chown or privileged execution.
   if(cap.passUser){const uid=process.getuid?.(),gid=process.getgid?.();if(uid===undefined||gid===undefined)throw Error('Worker host identity unavailable');args.push('--user',uid+':'+gid);}
   for(const m of mounts)args.push('--mount',bind(m));
   if(cap.autocrlf)await writeWorkerGitConfig(configDir,cap.autocrlf);
   for(const v of ['HOME=/factory/state','CLAUDE_CONFIG_DIR=/factory/state','XDG_CACHE_HOME=/factory/cache','npm_config_cache=/factory/cache/npm','NUGET_PACKAGES=/factory/cache/nuget','PIP_CACHE_DIR=/factory/cache/pip'])args.push('--env',v);
   const credentials:Record<string,string>={...launch.credentials};
   for(const k of ['ANTHROPIC_API_KEY','ANTHROPIC_AUTH_TOKEN','CLAUDE_CODE_OAUTH_TOKEN'])if(process.env[k]&&!credentials[k])credentials[k]=process.env[k]!;
   const reserved=new Set(['HOME','CLAUDE_CONFIG_DIR','XDG_CACHE_HOME','npm_config_cache','NUGET_PACKAGES','PIP_CACHE_DIR','PATH','DOCKER_HOST','DOCKER_CONTEXT']);
   for(const [k,v] of Object.entries(credentials)){if(!/^[A-Za-z_][A-Za-z0-9_]*$/.test(k)||reserved.has(k)||/[\r\n\0]/.test(v))throw Error('Invalid or reserved credential environment entry');}
   // Pass credential keys in argv, values via the short-lived Docker CLI environment.
   for(const key of Object.keys(credentials))args.push('--env',key);
   const investigation=a.kind==='investigation',tools=investigation?'Read,Grep,Glob':writable?'default':'Read,Grep,Glob,Bash';
   const allowed=['Read','Grep','Glob','mcp__factory-task__*',...(investigation?[]:['Bash']),...(writable?['Edit','Write',...profile.toolPreferences]:[])];
   args.push(r.imageId,'--print','--verbose','--output-format','stream-json','--model',profile.model,'--system-prompt-file','/factory/input/system.txt','--mcp-config','/factory/input/mcp.json','--strict-mcp-config','--permission-mode','dontAsk','--tools',tools,'--allowedTools',[...new Set(allowed)].join(','),'--settings',JSON.stringify({disableAllHooks:true}),'--setting-sources','project');
   for(const p of layout.repositories.filter(x=>x.path!==layout.cwd))args.push('--add-dir',p.path);
   if(resumeRef)args.push('--resume',resumeRef);
   this.save(r); // durable container creation intent before daemon side effects
   const created=await this.docker(args,r.endpoint,credentials,30000);
   if(!/^[a-f0-9]{64}$/.test(created))throw Error('Docker did not return a container ID');
   r.containerId=created;r.state='CREATED';this.save(r);
   const inspected=await this.inspect(r);if(!inspected||inspected.running)throw Error('Fresh stopped worker identity unavailable');
   let sawResult=false;
   const env=dockerEnvironment();delete env.DOCKER_CONTEXT;delete env.DOCKER_HOST;
   const proc=await this.supervisor.launch({attemptId:a.id,executable:this.executable,args:['--host',r.endpoint,'container','start','-a','-i',created],cwd:this.options.dataHome,env,input:JSON.stringify(input),deadlineMs,metadata:r.metadata,redact:[token,...Object.values(credentials)],validateResult:()=>sawResult?undefined:'Worker Claude Code exited without a final result event',onLine:(stream,line)=>{
    if(stream!=='stdout')return;const event=object(JSON.parse(line));if(event.type==='result')sawResult=true;
    return {sessionRef:text(event.session_id),providerError:event.type==='result'&&event.is_error===true?'Worker Claude Code reported unsuccessful result':undefined,meaningful:['assistant','user','result','tool_progress','tool_use_summary'].includes(String(event.type))};
   }});
   r.state='RUNNING';r.startedAt=now();this.save(r);
   let stoppedReason:string|undefined;
   const finish=async(result:ProcessResult):Promise<ProcessResult>=>{
    const c=await this.cleanup(r);const settled=result.settled&&c.settled;
    r.state=settled?'EXITED':'BLOCKED';r.reason=c.reason??stoppedReason??result.reason;r.outcome=stoppedReason?'CANCELLED':result.outcome;if(settled)r.endedAt=now();this.save(r);
    this.active.delete(a.id);this.mcp.revoke(a.id);await rm(secretsDir,{recursive:true,force:true}).catch(()=>{});
    return {...result,settled,reason:r.reason,outcome:r.outcome};
   };
   const completion=proc.completion.then(finish);
   const managed:ManagedProcess={record:proc.record,completion,stop:async(reason)=>{
    stoppedReason??=reason;await this.cleanup(r);await proc.stop(reason);return completion;
   }};
   this.active.set(a.id,managed);return managed;
  }catch(e){
   this.mcp.revoke(a.id);await rm(secretsDir,{recursive:true,force:true}).catch(()=>{});
   if(this.owns(a.id)){const c=await this.cleanup(r);r.state=c.settled?'EXITED':'BLOCKED';r.reason=c.reason??'Worker launch failed';r.outcome='FAILED';if(c.settled)r.endedAt=now();this.save(r);}
   // Docker diagnostic output/command args may include credential material; return bounded generic reason.
   throw Error('Worker launch failed; check worker status and prepared image/credentials');
  }
 }
 async stop(id:string,reason:string):Promise<ProcessResult>{const a=this.active.get(id);if(!a)throw Error('No active worker attempt');return a.stop(reason);}
 async stopAll(reason:string){return Promise.all([...this.active.values()].map(a=>a.stop(reason)));}
 /** Docker record owns workspace writer until daemon confirms absence/removal; CLI PID alone is not sufficient. */
 async reconcile(blockedOnly=false):Promise<ProcessResult[]>{
  const out:ProcessResult[]=[];
  for(const r of this.list().filter(x=>(blockedOnly?x.state==='BLOCKED':x.state!=='EXITED')&&!this.active.has(x.attemptId))){
   const c=await this.cleanup(r);r.state=c.settled?'EXITED':'BLOCKED';r.reason=c.reason??'Recovered interrupted worker; container absent or removed';r.outcome='FAILED';if(c.settled)r.endedAt=now();this.save(r);
   await rm(join(r.sessionDir,'input'),{recursive:true,force:true}).catch(()=>{});
   out.push({attemptId:r.attemptId,settled:c.settled,outcome:'FAILED',reason:r.reason,code:null,signal:null});
  }
  return out;
 }
}
