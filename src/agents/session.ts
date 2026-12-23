import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir,mkdtemp,writeFile,rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { Attempt,Task,Workflow } from '../domain/index.js';
import type { ProjectConfigStore } from '../project/config.js';
import type { TaskMcp } from '../mcp/task.js';
import { ProcessSupervisor,type ManagedProcess } from '../runtime/process.js';

const exec=promisify(execFile);
const readOnly=(a:Attempt)=>['planning','coordination','investigation','verification'].includes(a.kind);
type Obj=Record<string,unknown>;
export interface ClaudeProbe {available:boolean;reason?:string;version?:string;authenticated?:boolean;supportsResume:boolean;supportsSettingSources?:boolean;}
export interface HostRunnerOptions {dataHome:string;mcpUrl:string;executable?:string;}
export interface SessionLaunchOptions {resume?:string;context?:unknown;credentials?:Record<string,string>;}
const envKeys=new Set(['PATH','HOME','USER','LOGNAME','SHELL','USERPROFILE','HOMEDRIVE','HOMEPATH','TEMP','TMP','TMPDIR','SYSTEMROOT','COMSPEC','PATHEXT','LANG','LANGUAGE','TERM','COLORTERM','LD_LIBRARY_PATH','SSL_CERT_FILE','SSL_CERT_DIR','NODE_EXTRA_CA_CERTS','HTTP_PROXY','HTTPS_PROXY','ALL_PROXY','NO_PROXY','http_proxy','https_proxy','all_proxy','no_proxy','JAVA_HOME','DOTNET_ROOT','DOTNET_ROOT_X64','ANDROID_HOME','ANDROID_SDK_ROOT','GOROOT','GOPATH','CARGO_HOME','RUSTUP_HOME','NVM_DIR','PNPM_HOME','CLAUDE_CONFIG_DIR','ANTHROPIC_API_KEY','ANTHROPIC_AUTH_TOKEN','ANTHROPIC_BASE_URL','CLAUDE_CODE_OAUTH_TOKEN']);
function hostEnvironment():NodeJS.ProcessEnv{
 return Object.fromEntries(Object.entries(process.env).filter(([key])=>envKeys.has(key)||key.startsWith('LC_')||key.startsWith('XDG_')));
}
const safeProbeOpts=()=>({timeout:5000,maxBuffer:256*1024,encoding:'utf8' as const,windowsHide:true,env:hostEnvironment()});
const mandatory=['--print','--model','--output-format','--verbose','--system-prompt-file','--mcp-config','--strict-mcp-config','--permission-mode','--tools','--allowedTools','--add-dir','--settings'];
const asObject=(v:unknown):Obj=>v&&typeof v==='object'&&!Array.isArray(v)?v as Obj:{};

export class ClaudeHostRunner {
 private executable:string;
 private capability?:ClaudeProbe;
 private probing?:Promise<ClaudeProbe>;
 constructor(readonly supervisor:ProcessSupervisor,readonly project:ProjectConfigStore,readonly mcp:TaskMcp,readonly options:HostRunnerOptions){this.executable=options.executable??'claude';}
 async probe():Promise<ClaudeProbe>{
  if(this.probing)return this.probing;
  this.probing=this.detect();
  try{this.capability=await this.probing;return this.capability;}
  finally{this.probing=undefined;}
 }
 status(){return this.capability??{available:false,supportsResume:false,reason:'Claude Code probe not yet performed'};}
 private async detect():Promise<ClaudeProbe>{
  if(process.platform!=='linux')return {available:false,supportsResume:false,reason:'Host process supervision for this OS is not validated in this build'};
  let version:string|undefined;
  try{
   version=(await exec(this.executable,['--version'],safeProbeOpts())).stdout.trim();
   const h=(await exec(this.executable,['--help'],safeProbeOpts())).stdout;
   const supportsResume=h.includes('--resume'),supportsSettingSources=h.includes('--setting-sources');
   const missing=mandatory.filter(flag=>!h.includes(flag));
   if(missing.length)return {available:false,version,supportsResume,reason:'Installed Claude Code help does not advertise required capabilities: '+missing.join(', ')};
   try{await exec(this.executable,['auth','status'],safeProbeOpts());}
   catch(e){return {available:false,version,supportsResume,authenticated:false,reason:'Claude Code authentication status did not succeed; authenticate outside Factory and refresh probe'};}
   return {available:true,version,supportsResume,supportsSettingSources,authenticated:true};
  }catch(e){
   const code=(e as NodeJS.ErrnoException).code;
   return {available:false,version,supportsResume:false,reason:code==='ENOENT'?'Claude Code executable not found on PATH':'Claude Code capability probe failed ('+(code??'unknown')+')'};
  }
 }
 async launch(a:Attempt,launch:SessionLaunchOptions={}):Promise<ManagedProcess>{
  const cap=this.capability??await this.probe();
  if(!cap.available)throw Error(cap.reason??'Claude Code unavailable');
  if(a.status!=='RUNNING')throw Error('Attempt has not been admitted');
  const profile=this.project.snapshotProfile(a.profileId);
  if(profile.executionContext!=='host'&&!['planning','coordination'].includes(a.kind))throw Error('Attempt is not assigned to host execution');
  const d=this.mcp.scheduler.domain;
  const task=a.taskId?d.get<Task>('task',a.taskId):undefined;
  const workflow=d.get<Workflow>('workflow',a.workflowId);
  const config=this.project.get();
  const specialist=['code-review','test-qa','security-review'].includes(profile.role);
  const writer=!readOnly(a)&&!specialist;
  if(writer&&(!task?.hostWorkAuthorized||!config.policy.allowHostWork))throw Error('Host-native writes are not authorized for task');
  const repo=config.repositories.find(r=>r.kind==='project');
  if(!repo)throw Error('No project repository configured');
  const preview=this.project.preview(a.profileId,task?{taskId:task.id,title:task.title,description:task.description,references:task.references,attemptId:a.id}:{attemptId:a.id});
  const intent=this.mcp.scheduler.intent(a),continuation=intent.continuation;
  const input={protocol:{attemptId:a.id,workflowId:a.workflowId,taskId:a.taskId,kind:a.kind,action:'Read your assigned work using factory-task MCP and record structured outcomes there. Provider exit is not task acceptance.'},
   project:{id:config.id,name:config.name,language:config.language,environment:config.execution.environment,repositories:preview.project.repositories,services:config.services},
   workflow:{id:workflow.id,type:workflow.type,title:workflow.title,description:workflow.description},
   task,intent,skills:preview.skills,context:launch.context??continuation??intent.context};
  const materialTask=task?Object.fromEntries(Object.entries(task).filter(([key])=>!['status','approved','startedAt','completedAt','submissionId','ownerAcceptedSubmissionId','createdAt','updatedAt'].includes(key))):undefined;
  const resumeIdentity=JSON.stringify({profile,workflow:input.workflow,task:materialTask,repositories:config.repositories,services:config.services,language:config.language,environment:config.execution.environment,policy:config.policy});
  let resumeRef:string|undefined;
  if(launch.resume){
   const prior=this.supervisor.get(launch.resume);
   const meta=asObject(prior?.metadata);
   const sameContext=meta.workflowId===a.workflowId&&meta.taskId===a.taskId&&meta.kind===a.kind&&meta.resumeIdentity===resumeIdentity&&prior?.cwd===repo.path;
   if(prior?.state==='EXITED'&&prior.providerSessionRef&&sameContext&&cap.supportsResume)resumeRef=prior.providerSessionRef;
   else if(launch.context===undefined&&continuation===undefined)throw Error('Provider conversation not available for safe resume; supply focused continuation context');
  }
  // Store profile, instructions and non-secret context effective at this launch. Do not publish bearer credentials.
  const metadata={provider:'Claude Code',version:cap.version,workflowId:a.workflowId,taskId:a.taskId,kind:a.kind,profile,input,resumeRef,resumeIdentity};
  const root=join(this.options.dataHome,'sessions');
  await mkdir(root,{recursive:true,mode:0o700});
  const dir=await mkdtemp(join(root,'session-'));
  const mcpFile=join(dir,'mcp.json'),promptFile=join(dir,'system.txt');
  const deadlineMs=Math.min(profile.limits.deadlineMs,config.execution.deadlineMs);
  let token:string|undefined;
  try{
   token=this.mcp.issueCredential(a.id,deadlineMs+30_000);
   await writeFile(mcpFile,JSON.stringify({mcpServers:{'factory-task':{type:'http',url:this.options.mcpUrl,headers:{Authorization:'Bearer '+token}}}}),{mode:0o600,flag:'wx'});
   await writeFile(promptFile,profile.systemPrompt,{mode:0o600,flag:'wx'});
   // Explicit profile tools are preferences, not project resource access controls.
   const readonly=readOnly(a)&&a.kind!=='verification';
   const verifier=a.kind==='verification'||['code-review','test-qa','security-review'].includes(profile.role);
   const allowed=readonly?['Read','Grep','Glob','mcp__factory-task__*']:verifier?['Bash','Read','Grep','Glob','mcp__factory-task__*']:['Bash','Read','Grep','Glob','Edit','Write','mcp__factory-task__*',...profile.toolPreferences];
   const args=['--print','--verbose','--output-format','stream-json','--model',profile.model,'--system-prompt-file',promptFile,'--mcp-config',mcpFile,'--strict-mcp-config','--permission-mode','dontAsk','--tools',readonly?'Read,Grep,Glob':verifier?'Read,Grep,Glob,Bash':'default','--allowedTools',[...new Set(allowed)].join(',')];
   args.push('--settings',JSON.stringify({disableAllHooks:true}));
   if(cap.supportsSettingSources)args.push('--setting-sources','project');
   for(const other of config.repositories.filter(r=>r.id!==repo.id))args.push('--add-dir',other.path);
   if(resumeRef)args.push('--resume',resumeRef);
   const env={...hostEnvironment(),...launch.credentials};
   let sawResult=false;
   const managed=await this.supervisor.launch({attemptId:a.id,executable:this.executable,args,cwd:repo.path,env,input:JSON.stringify(input),deadlineMs,metadata,redact:[token,...Object.values(launch.credentials??{}),...[env.ANTHROPIC_API_KEY,env.ANTHROPIC_AUTH_TOKEN,env.CLAUDE_CODE_OAUTH_TOKEN].filter((v):v is string=>typeof v==='string')],validateResult:()=>sawResult?undefined:'Claude Code exited without a final result event',onLine:(stream,line)=>{
    if(stream!=='stdout')return;
    const event=asObject(JSON.parse(line));
    const sessionRef=typeof event.session_id==='string'?event.session_id:undefined;
    if(event.type==='result')sawResult=true;
    const providerError=event.type==='result'&&event.is_error===true?'Claude Code reported an unsuccessful result ('+String(event.subtype??'error')+')':undefined;
    return {sessionRef,providerError,meaningful:['assistant','user','result','tool_progress','tool_use_summary'].includes(String(event.type))};
   }});
   const completion=managed.completion.finally(async()=>{this.mcp.revoke(a.id);await rm(dir,{recursive:true,force:true}).catch(()=>{});});
   return {...managed,completion};
  }catch(e){this.mcp.revoke(a.id);await rm(dir,{recursive:true,force:true}).catch(()=>{});throw e;}
 }
}
