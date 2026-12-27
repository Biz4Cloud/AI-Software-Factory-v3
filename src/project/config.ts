import type { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { existsSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { listTemplates, profileFromTemplate, STARTER_SKILLS, templateFor, type AgentProfile, type Role } from '../agents/profiles.js';

export interface RepositoryConfig {
  id: string;
  path: string;
  kind: 'project' | 'reference';
  baseline: string;
  git: { branch: string; remote: string; autoPush: boolean; pushTriggersProduction?: boolean };
}
export interface CredentialReference {
  mechanism: string;
  reference: string;
  configKey: string;
}
export interface ServiceConfig {
  id: string;
  name: string;
  environment: 'development' | 'test' | 'production';
  endpoint: string;
  credentials: CredentialReference[];
}
export interface ProjectConfig {
  id: string;
  name: string;
  repositories: RepositoryConfig[];
  services: ServiceConfig[];
  profiles: AgentProfile[];
  execution: { environment: 'development'|'test'; workerImage: string; capacity: number; deadlineMs: number; maxRetries: number };
  language: { documentation: string; communication: string };
  policy: { independentReview: boolean; requireOwnerAcceptance: boolean; allowHostWork: boolean };
}
export interface ConfigurationIssue { code: string; message: string; subject?: string }
export interface ProjectOptions {
  dataHome?: string;
  canChangeMaterial?: (before: ProjectConfig, after: ProjectConfig, changes: string[], revalidation?: unknown) => boolean;
  /** Unfinished work that still names this profile; empty when it can be deleted. */
  profileUses?: (profileId: string) => string[];
}
type Obj = Record<string, unknown>;
const object = (value: unknown, what: string): Obj => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(what + ' must be an object');
  return value as Obj;
};
const allowed = (value: Obj, keys: readonly string[], what: string): void => {
  for (const name of Object.keys(value)) if (!keys.includes(name)) throw new Error('Unknown ' + what + ' field: ' + name);
};
const text = (value: unknown, what: string, empty = false): string => {
  if (typeof value !== 'string' || (!empty && !value.trim())) throw new Error(what + ' is required');
  if (value.includes('\0')) throw new Error(what + ' contains an invalid character');
  return value;
};
const flag = (value: unknown, what: string): boolean => {
  if (typeof value !== 'boolean') throw new Error(what + ' must be boolean');
  return value;
};
const integer = (value: unknown, what: string, min: number): number => {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min) throw new Error(what + ' must be an integer >= ' + min);
  return value;
};
const list = <T>(value: unknown, what: string, fn: (item: unknown) => T): T[] => {
  if (!Array.isArray(value)) throw new Error(what + ' must be an array');
  return value.map(fn);
};
const strings = (value: unknown, what: string) => list(value, what, item => text(item, what));
const duplicate = (value: readonly string[], what: string): void => {
  if (new Set(value).size !== value.length) throw new Error('Duplicate ' + what);
};
const id = (value: unknown, what: string): string => {
  const s = text(value, what);
  if (!/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(s) || s === '.' || s === '..') throw new Error('Invalid ' + what);
  return s;
};
function canonicalPath(path: string): string {
  if (!isAbsolute(path)) throw new Error('Repository path must be absolute');
  const resolved = resolve(path);
  return existsSync(resolved) ? realpathSync(resolved) : resolved;
}
function inside(parent: string, child: string): boolean {
  const rel = relative(parent, child);
  return rel === '' || (!isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep));
}
/** Hosts also accept a token in the place of the user name. */
const tokenLike = /^(gh[a-z]_|github_pat_|gl[a-z]+-|ATATT|ATCTT|ATBB)|^[A-Za-z0-9_-]{40,}$/;
function noEmbeddedCredentials(value: string, what: string, userName = false): string {
  if (/[\r\n]/.test(value)) throw new Error(what + ' contains a line break');
  if (value.includes('://')) {
    let url: URL;
    try { url = new URL(value); } catch { throw new Error('Invalid ' + what); }
    if (userName && !url.password && !url.hash && !url.search && !tokenLike.test(url.username)) return value;
    if (url.username || url.password || url.hash || url.search) throw new Error(what + ' must not embed credentials, fragments or query values' + (userName ? '. A user name is allowed, a password or token is not' : ''));
  }
  return value;
}
function repo(value: unknown): RepositoryConfig {
  const v = object(value, 'Repository'); allowed(v, ['id','path','kind','baseline','git'], 'repository');
  if (v.kind !== 'project' && v.kind !== 'reference') throw new Error('Repository kind must be project or reference');
  const g = v.git === undefined ? {} : object(v.git, 'Git policy');
  allowed(g, ['branch','remote','autoPush','pushTriggersProduction'], 'git policy');
  const git = { branch: text(g.branch ?? '', 'Git branch', true), remote: noEmbeddedCredentials(text(g.remote ?? '', 'Git remote', true), 'Git remote', true), autoPush: flag(g.autoPush ?? (v.kind === 'project'), 'Auto push'), ...(g.pushTriggersProduction!==undefined?{pushTriggersProduction:flag(g.pushTriggersProduction,'Push triggers production')}: {}) };
  if (v.kind === 'reference' && git.autoPush) throw new Error('Reference repositories cannot be configured for push');
  return { id: id(v.id,'repository id'), path: canonicalPath(text(v.path, 'Repository path')), kind: v.kind, baseline: text(v.baseline ?? '', 'Approved baseline', true), git };
}
function credential(value: unknown): CredentialReference {
  const v = object(value,'Credential reference'); allowed(v, ['mechanism','reference','configKey'], 'credential reference');
  return { mechanism: id(v.mechanism,'credential mechanism'), reference: text(v.reference,'Credential reference'), configKey: id(v.configKey,'configuration key') };
}
function service(value: unknown): ServiceConfig {
  const v = object(value,'Service'); allowed(v,['id','name','environment','endpoint','credentials'],'service');
  if (v.environment !== 'development' && v.environment !== 'test' && v.environment !== 'production') throw new Error('Invalid service environment');
  const creds = list(v.credentials ?? [],'Credentials',credential);
  duplicate(creds.map(x=>x.configKey),'credential configuration key');
  return { id:id(v.id,'service id'), name:text(v.name,'Service name'), environment:v.environment, endpoint:noEmbeddedCredentials(text(v.endpoint,'Service endpoint'),'Service endpoint'), credentials:creds };
}
function updateProfile(previous: AgentProfile, value: unknown): AgentProfile {
  const v = object(value,'Profile change');
  allowed(v, ['name','description','responsibilities','systemPrompt','model','skills','toolPreferences','executionContext','limits','enabled'], 'profile');
  const c = { ...previous, ...v };
  const limits = object(c.limits, 'Profile limits');
  allowed(limits,['deadlineMs','maxRetries'],'profile limits');
  if (c.executionContext !== 'host' && c.executionContext !== 'container') throw new Error('Invalid execution context');
  if ((previous.role === 'planning' || previous.role === 'coordinator') && c.executionContext !== 'host') throw new Error('Planning and coordinator require the host context');
  const skills = strings(c.skills,'Skill references');
  duplicate(skills,'skill reference');
  for (const ref of skills) if (ref.startsWith('builtin:') && !Object.hasOwn(STARTER_SKILLS, ref)) throw new Error('Unknown built-in skill: '+ref);
  return {
    id:previous.id, templateId:previous.templateId, role:previous.role, name:text(c.name,'Profile name'),
    description:text(c.description,'Profile description',true), responsibilities:strings(c.responsibilities,'Responsibilities'),
    systemPrompt:text(c.systemPrompt,'Full system prompt'), model:modelName(c.model), skills,
    toolPreferences:strings(c.toolPreferences,'Tool preferences'), executionContext:c.executionContext,
    limits:{deadlineMs:integer(limits.deadlineMs ?? previous.limits.deadlineMs,'Deadline',1),maxRetries:integer(limits.maxRetries ?? previous.limits.maxRetries,'Maximum retries',0)},
    enabled:flag(c.enabled,'Enabled'),
  };
}
/** The name goes to the Claude Code command line. Whether it exists is known only to Claude; see `session.checkModel`. */
export function modelName(value: unknown): string {
  const name = text(value,'Model');
  if (/\s/.test(name) || name.startsWith('-')) throw new Error('Model must be one name without spaces, such as sonnet');
  return name;
}
const initial = (): ProjectConfig => ({
  id:randomUUID(), name:'Factory project', repositories:[], services:[],
  profiles:listTemplates().map(t=>profileFromTemplate(t.id,t.id)),
  execution:{environment:'development',workerImage:'',capacity:10,deadlineMs:3_600_000,maxRetries:2},
  language:{documentation:'English',communication:'English'},
  policy:{independentReview:true,requireOwnerAcceptance:false,allowHostWork:false},
});
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
export interface PreviewContext {
  taskId?: string; title?: string; description?: string; references?: string[];
  attemptId?: string;
}
export interface ProfilePreview {
  profile: AgentProfile;
  systemPrompt: string;
  skills: { reference: string; instructions?: string }[];
  project: { id: string; name: string; repositories: Pick<RepositoryConfig,'id'|'kind'|'path'|'baseline'>[]; language: ProjectConfig['language']; environment: ProjectConfig['execution']['environment']; services: ServiceConfig[] };
  task: Omit<PreviewContext,'attemptId'>;
  protocol: { taskId?: string; attemptId?: string; role: Role };
}

/** One row in the engine-owned database; no separate configuration writer or secret store. */
export class ProjectConfigStore {
  constructor(private readonly db: DatabaseSync, private readonly options: ProjectOptions = {}) {
    db.exec('CREATE TABLE IF NOT EXISTS project_configuration (singleton INTEGER PRIMARY KEY CHECK(singleton=1), value TEXT NOT NULL)');
    if (!db.prepare('SELECT 1 FROM project_configuration WHERE singleton=1').get()) {
      db.prepare('INSERT INTO project_configuration(singleton,value) VALUES(1,?)').run(JSON.stringify(initial()));
    }
  }
  get(): ProjectConfig {
    return JSON.parse((this.db.prepare('SELECT value FROM project_configuration WHERE singleton=1').get() as { value: string }).value) as ProjectConfig;
  }
  private write(config: ProjectConfig): ProjectConfig {
    this.db.prepare('UPDATE project_configuration SET value=? WHERE singleton=1').run(JSON.stringify(config));
    return structuredClone(config);
  }
  configure(input: unknown): ProjectConfig {
    const patch = object(input,'Project configuration'); allowed(patch,['name','repositories','services','execution','language','policy','revalidation'],'project configuration');
    const before = this.get();
    const next = structuredClone(before);
    if (patch.name !== undefined) next.name = text(patch.name,'Project name');
    if (patch.repositories !== undefined) {
      next.repositories = list(patch.repositories,'Repositories',repo);
      duplicate(next.repositories.map(r=>r.id),'repository id');
      for (let i=0; i<next.repositories.length; i++) {
        const a = next.repositories[i]!;
        for (const b of next.repositories.slice(i+1)) if (inside(a.path,b.path)||inside(b.path,a.path)) throw new Error('Repository paths must not overlap');
        if (this.options.dataHome && (inside(a.path,canonicalPath(this.options.dataHome))||inside(canonicalPath(this.options.dataHome),a.path))) throw new Error('Data home and repository paths must not overlap');
      }
    }
    if (patch.services !== undefined) {
      next.services = list(patch.services,'Services',service);
      duplicate(next.services.map(s=>s.id),'service id');
    }
    if (patch.execution !== undefined) {
      const p=object(patch.execution,'Execution configuration'); allowed(p,['environment','workerImage','capacity','deadlineMs','maxRetries'],'execution');
      const environment=p.environment??before.execution.environment??'development';
      if(environment!=='development'&&environment!=='test')throw Error('Ordinary execution requires development or test environment');
      next.execution={environment,workerImage:text(p.workerImage??before.execution.workerImage,'Worker image',true),capacity:integer(p.capacity??before.execution.capacity,'Worker capacity',1),deadlineMs:integer(p.deadlineMs??before.execution.deadlineMs,'Deadline',1),maxRetries:integer(p.maxRetries??before.execution.maxRetries,'Maximum retries',0)};
    }
    if (patch.language !== undefined) {
      const p=object(patch.language,'Language configuration'); allowed(p,['documentation','communication'],'language');
      next.language={documentation:text(p.documentation??before.language.documentation,'Documentation language'),communication:text(p.communication??before.language.communication,'Communication language')};
    }
    if (patch.policy !== undefined) {
      const p=object(patch.policy,'Project policy'); allowed(p,['independentReview','requireOwnerAcceptance','allowHostWork'],'policy');
      next.policy={independentReview:flag(p.independentReview??before.policy.independentReview,'Independent review'),requireOwnerAcceptance:flag(p.requireOwnerAcceptance??before.policy.requireOwnerAcceptance,'Owner acceptance'),allowHostWork:flag(p.allowHostWork??before.policy.allowHostWork,'Host work')};
      if (!next.policy.independentReview) throw new Error('Independent review of Factory-produced code is required');
    }
    const material = [
      ...(!same(before.repositories,next.repositories)?['repositories']:[]),
      ...(!same(before.services,next.services)?['services']:[]),
      ...(!same(before.policy,next.policy)?['review/delivery authority']:[]),
      ...(before.execution.workerImage!==next.execution.workerImage?['worker image']:[]),
      ...(before.execution.environment!==next.execution.environment?['execution environment']:[]),
    ];
    if (material.length) {
      const safe = this.options.canChangeMaterial ? this.options.canChangeMaterial(before,next,material,patch.revalidation) : before.repositories.length === 0 && before.services.length === 0;
      if (!safe) throw new Error('Settle affected work and revalidate prerequisites, evidence and authorization before material configuration changes: '+material.join(', '));
    }
    return this.write(next);
  }
  listTemplates() { return listTemplates(); }
  listProfiles(): AgentProfile[] { return this.get().profiles; }
  getProfile(profileId: string): AgentProfile {
    const profile = this.get().profiles.find(p=>p.id===profileId);
    if (!profile) throw new Error('Unknown profile: '+profileId);
    return profile;
  }
  createProfile(templateId: string, overrides: unknown = {}): AgentProfile {
    const next = this.get();
    const profile=updateProfile(profileFromTemplate(templateId, randomUUID()), overrides);
    next.profiles.push(profile);
    this.write(next); return structuredClone(profile);
  }
  saveProfile(profileId: string, patch: unknown): AgentProfile {
    const next = this.get();
    const index = next.profiles.findIndex(p=>p.id===profileId);
    if(index<0) throw new Error('Unknown profile: '+profileId);
    const profile=updateProfile(next.profiles[index]!,patch);
    next.profiles[index]=profile; this.write(next); return structuredClone(profile);
  }
  /** Finished runs keep the profile they recorded; unfinished work must not lose its agent. */
  deleteProfile(profileId: string): { id: string; deleted: true } {
    const profile=this.getProfile(profileId);
    const uses=this.options.profileUses?.(profileId)??[];
    if (uses.length) throw new Error('Profile '+profile.name+' is still used by unfinished work: '+uses.join(', ')+'. Give this work another profile or finish it first; to stop new work now, disable the profile');
    const next=this.get();
    next.profiles=next.profiles.filter(p=>p.id!==profileId);
    this.write(next); return {id:profileId,deleted:true};
  }
  resetPrompt(profileId: string): AgentProfile {
    const profile=this.getProfile(profileId);
    const template=templateFor(profile.templateId);
    if (!template) throw new Error('Template no longer available: '+profile.templateId);
    return this.saveProfile(profileId,{systemPrompt:template.systemPrompt});
  }
  snapshotProfile(profileId: string): AgentProfile {
    const profile=this.getProfile(profileId);
    if (!profile.enabled) throw new Error('Profile disabled; select an enabled profile or update project configuration: '+profileId);
    return structuredClone(profile);
  }
  preview(profileId: string, rawContext?: unknown): ProfilePreview {
    const profile=this.getProfile(profileId);
    const config=this.get();
    const c = rawContext === undefined ? {} : object(rawContext,'Preview context');
    allowed(c,['taskId','title','description','references','attemptId'],'preview context');
    const task:PreviewContext={};
    for(const key of ['taskId','title','description','attemptId'] as const) if(c[key]!==undefined) task[key]=text(c[key],'Preview '+key);
    if (c.references!==undefined) task.references=strings(c.references,'Preview references');
    const {attemptId,...taskContext}=task;
    return {profile,systemPrompt:profile.systemPrompt,skills:profile.skills.map(reference=>({reference,...(Object.hasOwn(STARTER_SKILLS,reference)?{instructions:STARTER_SKILLS[reference]}:{})})),project:{id:config.id,name:config.name,repositories:config.repositories.map(({id,kind,path,baseline})=>({id,kind,path,baseline})),language:config.language,environment:config.execution.environment??'development',services:config.services},task:taskContext,protocol:{taskId:task.taskId,attemptId,role:profile.role}};
  }
  validate(): ConfigurationIssue[] {
    const config=this.get(); const issues:ConfigurationIssue[]=[];
    if(!config.repositories.some(r=>r.kind==='project')) issues.push({code:'PROJECT_REPOSITORY_REQUIRED',message:'Configure at least one project repository'});
    for(const r of config.repositories){
      try { if(!statSync(r.path).isDirectory()) throw new Error('not a directory'); } catch { issues.push({code:'REPOSITORY_UNAVAILABLE',message:'Repository directory is unavailable',subject:r.id}); continue; }
      // Git reports changes from its top folder; a subfolder would never match its own changes.
      if(r.kind==='project'&&!existsSync(join(r.path,'.git'))) issues.push({code:'REPOSITORY_NOT_TOP_FOLDER',message:'This folder is not the top folder of a Git repository. Choose the top folder and limit the work with task paths',subject:r.id});
      if(!r.baseline) issues.push({code:'BASELINE_REQUIRED',message:'Provide an approved source baseline',subject:r.id});
      if(r.kind==='project'&&r.git.autoPush&&(!r.git.remote||!r.git.branch)) issues.push({code:'GIT_TARGET_REQUIRED',message:'Configure the approved remote and branch or disable automatic push',subject:r.id});
    }
    if(!config.execution.workerImage) issues.push({code:'WORKER_IMAGE_REQUIRED',message:'Configure a prepared worker image'});
    if(!config.profiles.some(p=>p.enabled)) issues.push({code:'NO_ENABLED_PROFILE',message:'Enable at least one applicable project agent profile'});
    return issues;
  }
  dispatch(action: string, args: unknown = {}): unknown {
    const a=object(args,'Command arguments');
    switch(action){
      case 'project.get': return this.get();
      case 'project.configure': return this.configure(a);
      case 'project.validate': return this.validate();
      case 'project.templates': return this.listTemplates();
      case 'project.profiles': return this.listProfiles();
      case 'project.profile': return this.getProfile(text(a.id,'Profile ID'));
      case 'project.createProfile': return this.createProfile(text(a.templateId,'Template ID'),a.overrides??{});
      case 'project.saveProfile': return this.saveProfile(text(a.id,'Profile ID'),a.patch);
      case 'project.deleteProfile': return this.deleteProfile(text(a.id,'Profile ID'));
      case 'project.resetPrompt': return this.resetPrompt(text(a.id,'Profile ID'));
      case 'project.preview': return this.preview(text(a.id,'Profile ID'),a.context);
      default: throw new Error('Unknown project command: '+action);
    }
  }
}
