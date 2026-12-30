import { randomBytes } from 'node:crypto';
import type { IncomingMessage,ServerResponse } from 'node:http';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { CallToolRequestSchema,ListToolsRequestSchema,type Tool } from '@modelcontextprotocol/sdk/types.js';
import { outsideScope,type Attempt,type Submission,type Task } from '../domain/index.js';
import { Scheduler } from '../engine/scheduler.js';
import type { ExternalIntegration } from '../engine/external.js';

const string={type:'string'} as const;
const anything={};
const results=['PASS','FAIL','BLOCKED','NOT_RUN'] as const;
const resultType={type:'string',enum:[...results]} as const;
const checkItem={type:'object',properties:{criterionId:string,result:resultType,evidence:anything},required:['criterionId','result']} as const;
const array={type:'array'} as const;
const optionItem={anyOf:[{type:'string'},{type:'object',properties:{label:{type:'string'},description:{type:'string',description:'What happens with this option, preferably with a short example'}},required:['label'],additionalProperties:false}]} as const;
function tool(name:string,description:string,properties:Record<string,object>={},required:string[]=[]):Tool{
 return {name,description,inputSchema:{type:'object',properties,required,additionalProperties:false}};
}
const tools:Tool[]=[
 tool('external_begin','Register external operation before submission; only submit when created is true. For a production release use environment production and the exact provider, target and productionAuthorizationId from productionReleases in read_work; without one, ask the owner with request_decision',{provider:string,target:string,environment:string,submissionKey:string,productionAuthorizationId:string},['provider','target','submissionKey']),
 tool('external_attach_reference','Record actual provider operation reference immediately after submission',{id:string,operationRef:string},['id','operationRef']),
 tool('external_list','Read external operation status for assigned task'),
 tool('read_work','Read your assigned context, task, decisions and relevant evidence'),
 tool('report_progress','Record bounded progress or findings',{message:string,evidence:anything},['message']),
 tool('declare_intent','Extend intended writes/resources within approved scope before conflicting work begins',{writes:array,resources:array}),
 tool('request_assistance','Request an enabled specialist on the same task; no new task',{profileId:string,desiredResult:string,context:anything,writes:array,resources:array},['profileId','desiredResult']),
 tool('request_decision','Ask owner a concrete decision on current subject. Give each option a short label and a description of its result; when you prefer one, set recommendedOption to its exact label and recommendation to the reason',{question:string,options:{type:'array',items:optionItem},recommendedOption:string,recommendation:string,evidence:anything},['question']),
 tool('report_blocker','Record semantic ambiguity, unresolved conflict or decomposition need',{category:string,description:string},['category','description']),
 tool('propose_work','Record a proposed plan, decomposition or amendment, not approval',{proposal:anything,reason:string},['proposal','reason']),
 tool('resolve_issue','Record concrete resolution of your assigned semantic issue',{id:string,resolution:string},['id','resolution']),
 tool('submit_candidate','Stage candidate for submission after contributing processes settle',{outcome:string,baseline:anything,changes:anything,evidence:anything,limitations:anything,checks:{type:'array',items:checkItem}},['outcome']),
 tool('submit_review','Stage independent review result for current candidate',{submissionId:string,result:resultType,findings:anything,candidateDigest:string,commitMessage:string},['submissionId','result']),
 tool('submit_check','Stage criterion result for current candidate',{submissionId:string,criterionId:string,result:resultType,evidence:anything},['submissionId','criterionId','result']),
 tool('report_continuation','Report work completed, outstanding work, paths, evidence and reason; does not terminate process',{completed:string,outstanding:string,paths:array,evidence:anything,reason:string},['completed','outstanding','reason']),
 tool('report_assistance_result','Return specialist findings/changes to the requester',{result:string,evidence:anything},['result']),
];
type Obj=Record<string,unknown>;
const writing=(a:Attempt)=>['implementation','assistance'].includes(a.kind);
const permitted=(name:string,a:Attempt)=>name.startsWith('external_')?!!a.taskId&&(name==='external_list'||writing(a)):name==='request_assistance'||name==='report_continuation'?writing(a)||name==='report_continuation':
 name==='submit_candidate'?a.kind==='implementation':
 ['submit_review','submit_check'].includes(name)?a.kind==='verification':
 name==='report_assistance_result'?a.kind==='assistance':
 name==='resolve_issue'?a.kind==='coordination':
 name==='propose_work'?['planning','coordination','investigation'].includes(a.kind):true;
const fail=(res:ServerResponse,status:number,message:string)=>{res.writeHead(status,{'content-type':'application/json','cache-control':'no-store'});res.end(JSON.stringify({jsonrpc:'2.0',id:null,error:{code:-32000,message}}));};
export class TaskMcp{
 private credentials=new Map<string,{attemptId:string;expiresAt:number}>();
 constructor(readonly scheduler:Scheduler,readonly external?:ExternalIntegration,readonly checkProposal?:(a:Attempt,proposal:unknown)=>void){}
 /** Server-owned session secrets are never stored in task definitions or reported as evidence. */
 issueCredential(attemptId:string,ttlMs:number):string{
  const a=this.scheduler.domain.get<Attempt>('attempt',attemptId);
  if(a.status!=='RUNNING'||!Number.isFinite(ttlMs)||ttlMs<=0)throw Error('Credential requires active attempt and positive expiry');
  const token=randomBytes(32).toString('base64url');this.credentials.set(token,{attemptId,expiresAt:Date.now()+ttlMs});return token;
 }
 revoke(attemptId:string){for(const [token,c] of this.credentials)if(c.attemptId===attemptId)this.credentials.delete(token);}
 private authenticate(auth:string|undefined):Attempt|undefined{
  if(!auth?.startsWith('Bearer '))return;
  const token=auth.slice(7),c=this.credentials.get(token);
  if(!c)return;
  if(c.expiresAt<=Date.now()){this.credentials.delete(token);return;}
  const a=this.scheduler.domain.get<Attempt>('attempt',c.attemptId);
  if(a.status!=='RUNNING'){this.revoke(a.id);return;}
  return a;
 }
 /** Refuse evidence that the domain would reject after the session, while the agent can still correct it. */
 private currentSubmission(task:Task,p:Obj):Submission{
  if(!task.submissionId||p.submissionId!==task.submissionId)throw Error('submissionId must be the current submission: '+(task.submissionId??'none'));
  return this.scheduler.domain.get<Submission>('submission',task.submissionId);
 }
 private knownCriterion(task:Task,id:unknown){if(!task.acceptanceCriteria.some(c=>c.id===id))throw Error('Unknown criterionId '+String(id)+'; use one of '+task.acceptanceCriteria.map(c=>c.id).join(', '));}
 private call(a:Attempt,name:string,p:Obj){
  // Re-read identity immediately before mutation, including after HTTP request-body handling.
  a=this.scheduler.domain.get<Attempt>('attempt',a.id);
  if(a.status!=='RUNNING'||!permitted(name,a))throw Error('Attempt cannot perform this action');
  const d=this.scheduler.domain;
  if(name.startsWith('external_')){if(!this.external)throw Error('External operations unavailable');return this.external.agentAction(a,name,p);}
  switch(name){
   case 'read_work':{
    const task=a.taskId?d.get<Task>('task',a.taskId):undefined;
    const project=this.scheduler.project.get();
    const outside=task?.submissionId?outsideScope(d.get<Submission>('submission',task.submissionId)):[];
    return {attempt:a,workflow:d.execute('workflow.get',{id:a.workflowId}),task,intent:this.scheduler.intent(a),
      project:{id:project.id,name:project.name,repositories:project.repositories,services:project.services,language:project.language},
      profiles:project.profiles.filter(x=>x.enabled).map(({id,name,role,description})=>({id,name,role,description})),
      decisions:d.execute('decision.list',{workflowId:a.workflowId}),
      conversation:d.execute('conversation.list',{workflowId:a.workflowId}),
      productionReleases:task&&writing(a)?this.external?.releases(task.id)??[]:[],
      ...(outside.length?{filesOutsideScope:outside}:{}),
      submissions:task?d.execute('submission.list',{taskId:task.id}):[],
      issues:this.scheduler.issues().filter(i=>i.attemptId===a.id),
      reports:task?this.scheduler.reports().filter(r=>r.taskId===task.id):this.scheduler.reports().filter(r=>r.workflowId===a.workflowId)};
   }
   case 'declare_intent':return this.scheduler.declareIntent(a,p);
   case 'request_assistance':return this.scheduler.requestAssistance(a,p);
   case 'request_decision':return d.execute('decision.create',{workflowId:a.workflowId,taskId:a.taskId,question:p.question,options:p.options,recommendedOption:p.recommendedOption,recommendation:p.recommendation,evidence:p.evidence});
   case 'report_blocker':return this.scheduler.issue(a,p);
   case 'resolve_issue':return this.scheduler.resolveIssue(a,p);
   // An unusable proposal is refused while the agent can still correct it; nothing is applied or approved here.
   case 'propose_work':this.checkProposal?.(a,p.proposal);return this.scheduler.report(a,name,p);
   case 'report_progress':case 'report_continuation':case 'report_assistance_result':return this.scheduler.report(a,name,p);
   case 'submit_candidate':{
    if(this.external?.waiting(a.taskId!).length)throw Error('Resolve external operations before submission; checkpoint continuation while waiting');
    if(this.scheduler.blockingIssues(d.get<Task>('task',a.taskId!)).length)throw Error('Resolve applicable semantic blockers before submission');
    if(d.list<Attempt>('attempt',{taskId:a.taskId}).some(x=>x.id!==a.id&&['QUEUED','RUNNING'].includes(x.status)))throw Error('Settle contributing attempts before submission');
    for(const check of (p.checks??[]) as Obj[])this.knownCriterion(d.get<Task>('task',a.taskId!),check.criterionId);
    return this.scheduler.report(a,'submit',p);
   }
   case 'submit_review':{const task=d.get<Task>('task',a.taskId!);if(task.requiredDelivery&&this.scheduler.project.getProfile(a.profileId).role!=='code-review')throw Error('Source candidate approval requires independent Code Review profile');
    const sub=this.currentSubmission(task,p);
    if(sub.candidateDigest&&p.candidateDigest!==sub.candidateDigest)throw Error('candidateDigest must be the exact digest of the candidate you reviewed; copy it from the current submission in read_work');
    if(sub.candidateDigest&&p.result==='PASS'&&!p.commitMessage)throw Error('commitMessage is required to approve a source candidate');
    const outside=outsideScope(sub),findings=typeof p.findings==='string'?p.findings:JSON.stringify(p.findings??'');
    const unjudged=outside.filter(f=>!findings.includes(f.path));
    if(p.result==='PASS'&&unjudged.length)throw Error('These files lie outside the planned scope. Name each one in findings and say why the task needs it, or return the result with FAIL: '+unjudged.map(f=>f.path).join(', '));
    return this.scheduler.report(a,'review',p);}
   case 'submit_check':{const task=d.get<Task>('task',a.taskId!);this.currentSubmission(task,p);this.knownCriterion(task,p.criterionId);return this.scheduler.report(a,'check',p);}
   default:throw Error('Unknown Task MCP operation');
  }
 }
 /** Mount /mcp before owner-token handling. The owner token is not a session credential. */
 async handle(req:IncomingMessage,res:ServerResponse):Promise<void>{
  const a=this.authenticate(req.headers.authorization);
  if(!a){fail(res,401,'Invalid or expired attempt credential');return;}
  if(req.method!=='POST'){fail(res,405,'Method not allowed');return;}
  try{
   // Bound input before handing the already parsed request to the official SDK.
   const chunks:Buffer[]=[];let length=0;
   for await(const chunk of req){const data=Buffer.isBuffer(chunk)?chunk:Buffer.from(chunk);length+=data.length;if(length>1024*1024){fail(res,413,'MCP body exceeds 1 MiB');return;}chunks.push(data);}
   const body:unknown=JSON.parse(Buffer.concat(chunks).toString('utf8'));
   const server=new Server({name:'factory-task',version:'0.3.0'},{capabilities:{tools:{}}});
   server.setRequestHandler(ListToolsRequestSchema,async()=>({tools:tools.filter(t=>permitted(t.name,a))}));
   server.setRequestHandler(CallToolRequestSchema,async request=>{
    try{
     const definition=tools.find(t=>t.name===request.params.name);
     if(!definition)throw Error('Unknown Task MCP operation');
     const args=request.params.arguments??{};
     for(const key of Object.keys(args))if(!Object.hasOwn(definition.inputSchema.properties??{},key))throw Error('Unexpected field: '+key);
     for(const key of definition.inputSchema.required??[])if(args[key]===undefined)throw Error('Required field: '+key);
     for(const [key,value] of Object.entries(args)){
      const type=(definition.inputSchema.properties?.[key] as {type?:string}|undefined)?.type;
      if(type==='string'&&(typeof value!=='string'||!value.trim())||type==='array'&&!Array.isArray(value))throw Error('Invalid field: '+key);
      const allowed=(definition.inputSchema.properties?.[key] as {enum?:string[]}|undefined)?.enum;
      if(allowed&&!allowed.includes(value as string))throw Error('Invalid field: '+key+' must be one of '+allowed.join(', '));
      if(key==='checks')for(const [i,item] of (value as unknown[]).entries()){
       const check=item as {criterionId?:unknown;result?:unknown}|null;
       if(!check||typeof check!=='object'||typeof check.criterionId!=='string'||!check.criterionId.trim()||!results.includes(check.result as typeof results[number]))throw Error('Invalid checks['+i+']: each check needs criterionId (an acceptance criterion id) and result one of '+results.join(', '));
      }
     }
     const output=this.call(a,request.params.name,args);
     return {content:[{type:'text' as const,text:JSON.stringify(output??null)}]};
    }catch(e){return {isError:true,content:[{type:'text' as const,text:e instanceof Error?e.message:String(e)}]};}
   });
   const transport=new StreamableHTTPServerTransport({sessionIdGenerator:undefined,enableJsonResponse:true});
   res.once('close',()=>void server.close().catch(()=>{}));
   await server.connect(transport);
   await transport.handleRequest(req,res,body);
  }catch(e){if(!res.headersSent&&!res.destroyed)fail(res,400,e instanceof SyntaxError?'Invalid MCP JSON':'MCP request failed');}
 }
}
