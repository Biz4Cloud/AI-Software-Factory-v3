import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir,mkdtemp,writeFile,rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { Attempt,Task,Workflow } from '../domain/index.js';
import { modelName,type ProjectConfigStore } from '../project/config.js';
import type { TaskMcp } from '../mcp/task.js';
import { ProcessSupervisor,type ManagedProcess } from '../runtime/process.js';
import { processControlCapability } from '../runtime/process-control.js';
import { jobAvailable } from '../runtime/windows-job.js';
import { hostEnvironment,resolveExecutable } from '../runtime/host.js';

const exec=promisify(execFile);
const readOnly=(a:Attempt)=>['planning','coordination','investigation','verification'].includes(a.kind);
type Obj=Record<string,unknown>;
export interface ClaudeProbe {available:boolean;reason?:string;version?:string;authenticated?:boolean;supportsResume:boolean;supportsSettingSources?:boolean;}
/** `unknown` means Claude gave no answer about the model; it says nothing against the name. */
export interface ModelCheck {model:string;status:'available'|'unavailable'|'unknown';resolved?:string;detail?:string;}
export interface HostRunnerOptions {dataHome:string;mcpUrl:string;executable?:string;}
export interface SessionLaunchOptions {resume?:string;context?:unknown;credentials?:Record<string,string>;}
const safeProbeOpts=()=>({timeout:5000,maxBuffer:256*1024,encoding:'utf8' as const,windowsHide:true,env:hostEnvironment()});
const mandatory=['--print','--model','--output-format','--verbose','--system-prompt-file','--mcp-config','--strict-mcp-config','--permission-mode','--tools','--allowedTools','--add-dir','--settings'];
/** Claude Code may print a pair as `--system-prompt[-file]`; a flag is advertised if its name appears either way. */
export const advertises=(help:string,flag:string)=>help.includes(flag)||(flag.endsWith('-file')&&help.includes(flag.slice(0,-5)+'[-file]'));
const asObject=(v:unknown):Obj=>v&&typeof v==='object'&&!Array.isArray(v)?v as Obj:{};

/** Only a "not found" answer from Claude counts against a name; a login, network or usage problem does not. */
export function modelVerdict(model:string,stdout:string,failure?:{killed?:boolean;code?:unknown}):ModelCheck{
 let answer:Obj={};try{answer=asObject(JSON.parse(stdout));}catch{/* no structured answer */}
 if(answer.type==='result'&&answer.is_error!==true&&!failure){const resolved=Object.keys(asObject(answer.modelUsage))[0];return {model,status:'available',...(resolved?{resolved}:{})};}
 const detail=typeof answer.result==='string'&&answer.result?answer.result:failure?.killed?'Claude did not answer in time':failure?.code==='ENOENT'?'Claude Code executable not found on PATH':'Claude Code gave no usable answer';
 return {model,status:answer.api_error_status===404?'unavailable':'unknown',detail};
}

export class ClaudeHostRunner {
 private executable:string;
 private capability?:ClaudeProbe;
 private probing?:Promise<ClaudeProbe>;
 constructor(readonly supervisor:ProcessSupervisor,readonly project:ProjectConfigStore,readonly mcp:TaskMcp,readonly options:HostRunnerOptions){this.executable=options.executable??'claude';}
 private resolved?:string;
 async probe():Promise<ClaudeProbe>{
  if(this.probing)return this.probing;
  this.probing=this.detect();
  try{this.capability=await this.probing;return this.capability;}
  finally{this.probing=undefined;}
 }
 status(){return this.capability??{available:false,supportsResume:false,reason:'Claude Code probe not yet performed'};}
 /** Claude Code cannot list models, so one minimal request is the only real answer. Uses the login of this computer. */
 async checkModel(value:unknown):Promise<ModelCheck>{
  const model=modelName(value);
  let stdout='',failure:{killed?:boolean;code?:unknown}|undefined;
  try{
   this.resolved??=await resolveExecutable(this.executable,['node_modules','@anthropic-ai','claude-code','bin','claude.exe']);
   const args=['--print','--model',model,'--output-format','json','--tools','','--strict-mcp-config','--no-session-persistence','--settings',JSON.stringify({disableAllHooks:true}),'--system-prompt','Reply with OK.','OK'];
   if(this.capability?.supportsSettingSources)args.push('--setting-sources','');
   // Shorter than the ten seconds that the command line waits for an answer.
   const running=exec(this.resolved,args,{...safeProbeOpts(),timeout:8500,cwd:this.options.dataHome});
   running.child.stdin?.end();
   stdout=(await running).stdout;
  }catch(e){failure=e as typeof failure;stdout=String((e as {stdout?:unknown}).stdout??'');}
  return modelVerdict(model,stdout,failure);
 }
 private async detect():Promise<ClaudeProbe>{
  const control=await processControlCapability();
  if(!control.available)return {available:false,supportsResume:false,reason:control.reason};
  if(!await jobAvailable())return {available:false,supportsResume:false,reason:'Windows Job Object setup through PowerShell is unavailable or blocked by host policy; background processes of a session could not be stopped reliably'};
  let version:string|undefined;
  try{
   this.resolved=await resolveExecutable(this.executable,['node_modules','@anthropic-ai','claude-code','bin','claude.exe']);
   version=(await exec(this.resolved,['--version'],safeProbeOpts())).stdout.trim();
   const h=(await exec(this.resolved,['--help'],safeProbeOpts())).stdout;
   const supportsResume=h.includes('--resume'),supportsSettingSources=h.includes('--setting-sources');
   const missing=mandatory.filter(flag=>!advertises(h,flag));
   if(missing.length)return {available:false,version,supportsResume,reason:'Installed Claude Code help does not advertise required capabilities: '+missing.join(', ')};
   try{await exec(this.resolved,['auth','status'],safeProbeOpts());}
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
   // Claude Code otherwise defers MCP tools: a run that does not search for them ends without submitting its result.
   await writeFile(mcpFile,JSON.stringify({mcpServers:{'factory-task':{type:'http',alwaysLoad:true,url:this.options.mcpUrl,headers:{Authorization:'Bearer '+token}}}}),{mode:0o600,flag:'wx'});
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
   const managed=await this.supervisor.launch({contain:true,attemptId:a.id,executable:this.resolved??this.executable,args,cwd:repo.path,env,input:JSON.stringify(input),deadlineMs,metadata,redact:[token,...Object.values(launch.credentials??{}),...Object.entries(env).filter(([k,v])=>typeof v==='string'&&['ANTHROPIC_API_KEY','ANTHROPIC_AUTH_TOKEN','CLAUDE_CODE_OAUTH_TOKEN'].includes(k.toUpperCase())).map(([,v])=>v as string)],validateResult:()=>sawResult?undefined:'Claude Code exited without a final result event',onLine:(stream,line)=>{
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
