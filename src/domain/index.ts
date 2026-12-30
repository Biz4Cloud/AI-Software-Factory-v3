import type { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';

type Input = Record<string, unknown>;
type RecordType = 'workflow' | 'phase' | 'task' | 'attempt' | 'decision' | 'submission' | 'check' | 'review' | 'delivery' | 'conversation' | 'event';
type RecordBase = { id: string; createdAt: string; updatedAt: string };
type WorkflowStatus = 'DRAFT' | 'APPROVED' | 'ACTIVE' | 'PAUSED' | 'COMPLETED' | 'CANCELLED';
type TaskStatus = 'PENDING' | 'IN_PROGRESS' | 'IN_REVIEW' | 'COMPLETED' | 'CANCELLED';
type AttemptStatus = 'QUEUED' | 'RUNNING' | 'SUCCEEDED' | 'FAILED' | 'CANCELLED';
export type AttemptKind = 'planning' | 'investigation' | 'coordination' | 'implementation' | 'assistance' | 'verification';
export interface WritePath { repoId: string; path: string }
export interface WorkScope { description?: string; writes: WritePath[]; resources: string[] }
export interface Criterion { id: string; description: string }
export interface Workflow extends RecordBase {
  type: 'PLAN' | 'REQUEST'; title: string; description: string; status: WorkflowStatus;
  humanAcceptance: boolean; ownerAcceptedAt?: string; startedAt?: string; completedAt?: string; cancelledAt?: string;
}
export interface Phase extends RecordBase { workflowId: string; title: string; humanAcceptance: boolean; ownerAcceptedAt?: string; completedAt?: string }
export interface Task extends RecordBase {
  workflowId: string; parentId?: string; phaseId?: string; title: string; description: string;
  scope: WorkScope; deliverables: string[]; acceptanceCriteria: Criterion[]; dependencies: string[];
  executionMode: 'DIRECT' | 'DECOMPOSED'; primaryAgent: string; contributingAgents: string[];
  references: string[]; outOfScope: string[]; reviewRequirements: string[]; humanAcceptance: boolean;
  requiresReview: boolean; requiredDelivery: boolean; hostWorkAuthorized: boolean; approved: boolean; status: TaskStatus;
  startedAt?: string; completedAt?: string; cancelledAt?: string; submissionId?: string; ownerAcceptedSubmissionId?: string;
}
export interface Attempt extends RecordBase {
  workflowId: string; taskId?: string; profileId: string; kind: AttemptKind; status: AttemptStatus;
  requesterAttemptId?: string; submissionId?: string; details?: unknown; startedAt?: string; endedAt?: string; reason?: string;
}
export interface Decision extends RecordBase {
  workflowId: string; taskId?: string; phaseId?: string; question: string; options: string[];
  /** Explanations of individual options, and the option the asking agent recommends; recommendation is its reason. */
  optionDetails?: { label: string; description: string }[]; recommendedOption?: string;
  recommendation?: string; evidence?: unknown; status: 'PENDING' | 'ANSWERED' | 'WITHDRAWN'; answer?: string; answeredAt?: string;
  /** The work it was about was cancelled before the owner answered. */
  withdrawnAt?: string;
}
type Result = 'PASS' | 'FAIL' | 'BLOCKED' | 'NOT_RUN';
export interface Submission extends RecordBase { workflowId: string; taskId: string; outcome: string; baseline?: unknown; changes?: unknown; evidence?: unknown; limitations?: unknown; contributorSubmissions?: string[]; candidateDigest?: string }
export interface Check extends RecordBase { taskId: string; submissionId: string; criterionId: string; result: Result; evidence?: unknown }
export interface Review extends RecordBase { taskId: string; submissionId: string; attemptId: string; result: Result; findings?: unknown; candidateDigest?: string; commitMessage?: string }
export interface Delivery extends RecordBase { taskId: string; submissionId: string; result: Result; details?: unknown }
export interface Eligibility { id: string; state: 'READY' | 'WAITING' | 'RUNNING' | 'BLOCKED' | 'TERMINAL'; reasons: { code: string; detail?: string }[] }
/** Files of the captured change that lie outside the planned write scope; the independent review decides on them. */
export function outsideScope(s?: Submission): { repoId: string; path: string }[] {
  const repositories = (s?.changes as { repositories?: unknown } | undefined)?.repositories;
  return !s?.candidateDigest || !Array.isArray(repositories) ? [] : (repositories as { repoId: string; outside?: string[] }[]).flatMap(r => (r.outside ?? []).map(path => ({ repoId: r.repoId, path })));
}
class DomainError extends Error { constructor(readonly code: string, message: string) { super(message); this.name = 'DomainError'; } }
function fail(code: string, message: string): never { throw new DomainError(code, message); }
function obj(value: unknown): Input { if (!value || typeof value !== 'object' || Array.isArray(value)) fail('INVALID_INPUT', 'Expected an object'); return value as Input; }
function text(value: unknown, name: string): string { if (typeof value !== 'string' || !value.trim()) fail('INVALID_INPUT', name + ' must be a non-empty string'); return value; }
function optional(value: unknown, name: string): string | undefined { return value === undefined ? undefined : text(value, name); }
function texts(value: unknown, name: string, nonempty = false): string[] {
  if (value === undefined && !nonempty) return [];
  if (!Array.isArray(value) || (nonempty && !value.length)) fail('INVALID_INPUT', name + ' must contain strings');
  return [...new Set(value.map(v => text(v, name)))];
}
/** An option is a label, or a label with an explanation of its result. */
function decisionOptions(value: unknown): { options: string[]; optionDetails?: { label: string; description: string }[] } {
  if (value === undefined) return { options: [] };
  if (!Array.isArray(value)) fail('INVALID_INPUT', 'options must be a list');
  const parsed = value.map((v: unknown) => {
    if (typeof v === 'string') return { label: text(v, 'options') };
    const o = obj(v);
    for (const key of Object.keys(o)) if (key !== 'label' && key !== 'description') fail('INVALID_INPUT', 'Unknown option field ' + key + '; use label and description');
    return { label: text(o.label, 'option label'), description: optional(o.description, 'option description') };
  });
  const options = [...new Set(parsed.map(o => o.label))];
  const optionDetails = parsed.flatMap(o => o.description === undefined ? [] : [{ label: o.label, description: o.description }]);
  if (new Set(optionDetails.map(o => o.label)).size !== optionDetails.length) fail('INVALID_INPUT', 'Option labels must be unique');
  return { options, ...(optionDetails.length ? { optionDetails } : {}) };
}
function bool(value: unknown, name: string, fallback = false): boolean {
  if (value === undefined) return fallback;
  if (typeof value !== 'boolean') fail('INVALID_INPUT', name + ' must be boolean');
  return value;
}
function choice<T extends string>(value: unknown, name: string, choices: readonly T[]): T {
  if (typeof value !== 'string' || !choices.includes(value as T)) fail('INVALID_INPUT', name + ' must be one of ' + choices.join(', '));
  return value as T;
}
const now = () => new Date().toISOString();
const identity = (id?: unknown): string => id === undefined ? randomUUID() : text(id, 'id');
function base(id?: unknown): RecordBase { const t = now(); return { id: identity(id), createdAt: t, updatedAt: t }; }
const terminal = (t: Task) => t.status === 'COMPLETED' || t.status === 'CANCELLED';
const live = (a: Attempt) => a.status === 'QUEUED' || a.status === 'RUNNING';
const result = (v: unknown): Result => choice(v, 'result', ['PASS','FAIL','BLOCKED','NOT_RUN']);
function definition(input: Input, parent?: Task): Omit<Task, keyof RecordBase | 'workflowId' | 'parentId' | 'phaseId' | 'status' | 'approved'> {
  const scope = obj(input.scope);
  const writes = scope.writes ?? [];
  if (!Array.isArray(writes)) fail('INVALID_INPUT', 'scope.writes must be an array');
  const parsedWrites = writes.map(w => {
    const p = obj(w);
    const path = text(p.path, 'write path').replaceAll('\\', '/');
    if (path.startsWith('/') || /^[A-Za-z]:/.test(path) || path.split('/').includes('..')) fail('INVALID_INPUT', 'Write paths must be repository relative');
    return { repoId: text(p.repoId, 'write repository'), path };
  });
  const criteria = input.acceptanceCriteria;
  if (!Array.isArray(criteria) || !criteria.length) fail('INVALID_INPUT', 'acceptanceCriteria must contain observable criteria');
  const acceptanceCriteria = criteria.map(c => {
    const criterion = obj(c);
    return { id: text(criterion.id, 'criterion id'), description: text(criterion.description, 'criterion description') };
  });
  if (new Set(acceptanceCriteria.map(c => c.id)).size !== acceptanceCriteria.length) fail('INVALID_INPUT', 'Duplicate criterion identity');
  return {
    title: text(input.title, 'title'), description: text(input.description, 'description'),
    scope: { description: optional(scope.description, 'scope description'), writes: parsedWrites, resources: texts(scope.resources, 'resources') },
    deliverables: texts(input.deliverables, 'deliverables', true), acceptanceCriteria,
    dependencies: texts(input.dependencies, 'dependencies'),
    executionMode: choice(input.executionMode, 'executionMode', ['DIRECT','DECOMPOSED']),
    primaryAgent: text(input.primaryAgent, 'primaryAgent'), contributingAgents: texts(input.contributingAgents, 'contributingAgents'),
    references: texts(input.references, 'references'), outOfScope: texts(input.outOfScope, 'outOfScope'),
    reviewRequirements: texts(input.reviewRequirements, 'reviewRequirements'), humanAcceptance: bool(input.humanAcceptance, 'humanAcceptance'),
    requiresReview: bool(input.requiresReview, 'requiresReview') || (!parent && parsedWrites.length > 0),
    requiredDelivery: bool(input.requiredDelivery, 'requiredDelivery') || (!parent && parsedWrites.length > 0),
    hostWorkAuthorized: bool(input.hostWorkAuthorized,'hostWorkAuthorized',parent?.hostWorkAuthorized??false)
  };
}

/** Domain-only operations. Callers must establish owner/agent authority before dispatch. */
export class Domain {
  constructor(readonly db: DatabaseSync) {
    db.exec(`CREATE TABLE IF NOT EXISTS domain_records (
      type TEXT NOT NULL, id TEXT NOT NULL, body TEXT NOT NULL CHECK(json_valid(body)),
      PRIMARY KEY(type,id)
    );
    CREATE INDEX IF NOT EXISTS domain_workflow ON domain_records(type,json_extract(body,'$.workflowId'));
    CREATE INDEX IF NOT EXISTS domain_task ON domain_records(type,json_extract(body,'$.taskId'));`);
  }
  get<T extends RecordBase>(type: RecordType, id: string): T {
    const row = this.db.prepare('SELECT body FROM domain_records WHERE type=? AND id=?').get(type,id);
    if (!row) fail('NOT_FOUND', type + ' not found: ' + id);
    return JSON.parse(String(row.body)) as T;
  }
  list<T extends RecordBase>(type: RecordType, filter: { workflowId?: string; taskId?: string } = {}): T[] {
    const clauses = ['type=?'];
    const args = [type as string];
    if (filter.workflowId !== undefined) { clauses.push("json_extract(body,'$.workflowId')=?"); args.push(filter.workflowId); }
    if (filter.taskId !== undefined) { clauses.push("json_extract(body,'$.taskId')=?"); args.push(filter.taskId); }
    return this.db.prepare('SELECT body FROM domain_records WHERE ' + clauses.join(' AND ') + ' ORDER BY rowid').all(...args).map(r => JSON.parse(String(r.body)) as T);
  }
  private put<T extends RecordBase>(type: RecordType, record: T, insert = false): T {
    record.updatedAt = now();
    if (insert) {
      if (this.db.prepare('SELECT 1 FROM domain_records WHERE type=? AND id=?').get(type,record.id)) fail('DUPLICATE', type + ' id already exists: ' + record.id);
      this.db.prepare('INSERT INTO domain_records(type,id,body) VALUES(?,?,?)').run(type,record.id,JSON.stringify(record));
    } else this.db.prepare('UPDATE domain_records SET body=? WHERE type=? AND id=?').run(JSON.stringify(record),type,record.id);
    return record;
  }
  private event(workflowId: string, name: string, fields: Input = {}) {
    this.put('event', {...base(),workflowId,name,...fields},true);
  }
  private tasks(workflowId: string): Task[] { return this.list<Task>('task',{workflowId}); }
  private attempts(workflowId: string): Attempt[] { return this.list<Attempt>('attempt',{workflowId}); }
  private children(task: Task): Task[] { return this.tasks(task.workflowId).filter(t => t.parentId === task.id); }
  private related(task: Task): Set<string> { return new Set([task.id,...this.children(task).map(c => c.id)]); }
  private assertSettled(task: Task): void {
    if (this.attempts(task.workflowId).some(a => a.taskId && this.related(task).has(a.taskId) && live(a))) fail('ACTIVE_ATTEMPT','Settle queued/running attempts first');
  }
  private mutable(w: Workflow): void { if (w.status === 'COMPLETED' || w.status === 'CANCELLED') fail('TERMINAL_WORKFLOW','Workflow is historical; create a new Work Request'); }
  private requireOtherSettled(workflowId: string) {
    if (this.list<Workflow>('workflow').some(w => w.id !== workflowId && w.status === 'ACTIVE')) fail('WORKFLOW_ACTIVE','Pause and settle the active workflow first');
    if (this.list<Attempt>('attempt').some(a => a.workflowId !== workflowId && a.status === 'RUNNING')) fail('WORKFLOW_UNSETTLED','Previous workflow still has active attempts');
  }
  private validateGraph(task: Task) {
    const all = new Map(this.list<Task>('task').map(t => [t.id,t]));
    all.set(task.id,task);
    for (const other of all.values()) {
      for (const dep of other.dependencies) {
        const target = all.get(dep);
        if (!target) fail('DEPENDENCY_MISSING','Dependency does not exist: ' + dep);
        if (other.parentId ? target.parentId !== other.parentId : !!target.parentId) fail('INVALID_DEPENDENCY','Subtasks may depend on siblings only; top-level tasks depend on top-level tasks');
      }
    }
    const done = new Set<string>();
    const visiting = new Set<string>();
    const visit = (id: string) => {
      if (visiting.has(id)) fail('DEPENDENCY_CYCLE','Cycle at ' + id);
      if (done.has(id)) return;
      visiting.add(id);
      for (const dep of all.get(id)?.dependencies ?? []) visit(dep);
      visiting.delete(id); done.add(id);
    };
    for (const id of all.keys()) visit(id);
  }
  private checkChildScope(task: Task, parent: Task): void {
    if (parent.executionMode !== 'DECOMPOSED' || parent.parentId) fail('INVALID_HIERARCHY','Subtasks require a top-level DECOMPOSED parent');
    if (task.executionMode !== 'DIRECT') fail('INVALID_HIERARCHY','Nested decomposition is not supported');
    if (parent.workflowId !== task.workflowId || parent.phaseId !== task.phaseId) fail('INVALID_HIERARCHY','Subtask inherits parent workflow and phase');
    for (const write of task.scope.writes) {
      if (!parent.scope.writes.some(p => p.repoId === write.repoId && (p.path === '.' || p.path === write.path || write.path.startsWith(p.path.replace(/\/$/,'') + '/')))) fail('SCOPE_EXTENSION','Subtask write scope exceeds parent scope');
    }
    if(task.hostWorkAuthorized&&!parent.hostWorkAuthorized)fail('SCOPE_EXTENSION','Host work authorization exceeds parent scope');
    if (task.scope.resources.some(r => !parent.scope.resources.includes(r))) fail('SCOPE_EXTENSION','Subtask resource scope exceeds parent scope');
  }
  /** Top-level work that the owner has neither approved nor removed. It keeps a phased plan open. */
  private undecided(w: Workflow): Task[] { return this.tasks(w.id).filter(t => !t.approved && !t.parentId && !terminal(t)); }
  private withdrawDecisions(workflowId: string, taskIds?: Set<string>): void {
    for (const d of this.list<Decision>('decision',{workflowId})) if (d.status === 'PENDING' && (!taskIds || d.taskId && taskIds.has(d.taskId))) {
      d.status = 'WITHDRAWN'; d.withdrawnAt = now(); this.put('decision',d); this.event(workflowId,'decision.withdrawn',{decisionId:d.id,taskId:d.taskId});
    }
  }
  private canSettle(w: Workflow): boolean {
    if (this.undecided(w).length) return false;
    const required = this.tasks(w.id).filter(t => t.approved && !t.parentId);
    if (!required.length || required.some(t => t.status !== 'COMPLETED')) return false;
    if (this.list<Decision>('decision',{workflowId:w.id}).some(d=>d.status==='PENDING')) return false;
    const approvedPhaseIds = new Set(required.map(t => t.phaseId).filter(Boolean));
    if (this.list<Phase>('phase',{workflowId:w.id}).some(p => approvedPhaseIds.has(p.id) && p.humanAcceptance && !p.ownerAcceptedAt)) return false;
    if (w.humanAcceptance && !w.ownerAcceptedAt) return false;
    return !this.attempts(w.id).some(live);
  }
  private updatePhaseAndWorkflow(w: Workflow): void {
    const tasks = this.tasks(w.id);
    for (const phase of this.list<Phase>('phase',{workflowId:w.id})) {
      const required = tasks.filter(t => t.phaseId === phase.id && !t.parentId && t.approved);
      const completed = required.length > 0 && required.every(t => t.status === 'COMPLETED') && (!phase.humanAcceptance || !!phase.ownerAcceptedAt) && !this.list<Decision>('decision',{workflowId:w.id}).some(d=>d.status==='PENDING' && (!d.taskId ? !d.phaseId || d.phaseId===phase.id : tasks.some(t=>t.id===d.taskId&&t.phaseId===phase.id)));
      if (completed && !phase.completedAt) { phase.completedAt=now(); this.put('phase',phase); }
      else if (!completed && phase.completedAt) { delete phase.completedAt; delete phase.ownerAcceptedAt; this.put('phase',phase); }
    }
    if ((w.status === 'ACTIVE' || w.status === 'PAUSED') && this.canSettle(w)) {
      w.status = 'COMPLETED'; w.completedAt = now(); this.put('workflow',w); this.event(w.id,'workflow.completed');
    }
  }
  eligibility(id: string, ignoreAttempt?: string): Eligibility {
    const task = this.get<Task>('task',id);
    const workflow = this.get<Workflow>('workflow',task.workflowId);
    if (terminal(task)) return { id,state:'TERMINAL',reasons:[{code:task.status}] };
    const attempts = this.attempts(workflow.id).filter(a => a.taskId === id && a.id !== ignoreAttempt && a.kind === 'implementation' && live(a));
    const reasons: Eligibility['reasons'] = [];
    if (!task.approved) reasons.push({code:'APPROVAL_REQUIRED'});
    if (workflow.status !== 'ACTIVE') reasons.push({code:'WORKFLOW_NOT_ACTIVE',detail:workflow.status});
    if (task.status === 'IN_REVIEW') reasons.push({code:'AWAITING_VERIFICATION'});
    if (attempts.length && !attempts.some(a => a.status === 'RUNNING')) reasons.push({code:'IMPLEMENTATION_QUEUED',detail:attempts[0]?.id});
    const parent = task.parentId ? this.get<Task>('task',task.parentId) : undefined;
    if (parent && !parent.approved) reasons.push({code:'PARENT_APPROVAL_REQUIRED'});
    if (parent && terminal(parent)) reasons.push({code:'PARENT_TERMINAL',detail:parent.status});
    for (const dep of [...task.dependencies,...(parent?.dependencies ?? [])]) {
      const d = this.get<Task>('task',dep);
      if (d.status !== 'COMPLETED') reasons.push({code:'DEPENDENCY',detail:dep});
    }
    for (const d of this.list<Decision>('decision',{workflowId:workflow.id})) {
      if (d.status === 'PENDING' && (d.taskId ? [task.id,parent?.id].includes(d.taskId) : !d.phaseId || d.phaseId === task.phaseId)) reasons.push({code:'OWNER_DECISION',detail:d.id});
    }
    if (task.executionMode === 'DECOMPOSED') reasons.push({code:'DECOMPOSED_PARENT'});
    if (attempts.some(a => a.status === 'RUNNING')) return {id,state:'RUNNING',reasons};
    return {id,state:reasons.length ? (reasons.some(r => ['APPROVAL_REQUIRED','PARENT_APPROVAL_REQUIRED','OWNER_DECISION'].includes(r.code)) ? 'BLOCKED' : 'WAITING') : 'READY',reasons};
  }
  private startTask(task: Task, ignoreAttempt?: string): Task {
    const eligible = this.eligibility(task.id,ignoreAttempt);
    if (eligible.state !== 'READY') fail('NOT_ELIGIBLE',JSON.stringify(eligible.reasons));
    if (task.status === 'PENDING') {
      task.startedAt = now(); task.status = 'IN_PROGRESS'; this.put('task',task);
      if (task.parentId) {
        const p = this.get<Task>('task',task.parentId);
        if (p.status === 'PENDING') { p.status = 'IN_PROGRESS'; p.startedAt = now(); this.put('task',p); }
      }
      this.event(task.workflowId,'task.started',{taskId:task.id});
    }
    return task;
  }
  private current(task: Task): Submission {
    if (!task.submissionId || task.status !== 'IN_REVIEW') fail('NOT_IN_REVIEW','Current submission is required');
    return this.get<Submission>('submission',task.submissionId);
  }
  private activePhaseApproval(w: Workflow): void { delete w.ownerAcceptedAt; this.put('workflow',w); }
  private reopenTask(task: Task, reason: string): Task {
    const w = this.get<Workflow>('workflow',task.workflowId); this.mutable(w); this.assertSettled(task);
    if (task.status !== 'COMPLETED' && task.status !== 'IN_REVIEW') fail('INVALID_STATE','Only submitted or accepted work can reopen');
    task.status = 'IN_PROGRESS'; delete task.completedAt; delete task.submissionId; delete task.ownerAcceptedSubmissionId; this.put('task',task);
    if (task.parentId) {
      const p=this.get<Task>('task',task.parentId);
      if (p.status === 'IN_REVIEW' || p.status === 'COMPLETED') {
        this.assertSettled(p); p.status='IN_PROGRESS'; delete p.completedAt; delete p.submissionId; delete p.ownerAcceptedSubmissionId; this.put('task',p);
      }
    }
    if (task.phaseId) {
      const phase = this.get<Phase>('phase',task.phaseId);
      delete phase.completedAt; delete phase.ownerAcceptedAt; this.put('phase',phase);
    }
    this.activePhaseApproval(w);
    this.event(w.id,'task.reopened',{taskId:task.id,reason});
    return task;
  }

  /** Called by the owner configuration command inside its shared write transaction. */
  revalidateConfiguration(ids: Set<string>, reason: string, requireOwnerAcceptance: boolean): void {
    for(const id of ids){
      const t=this.get<Task>('task',id),w=this.get<Workflow>('workflow',t.workflowId);
      this.mutable(w);this.assertSettled(t);
      // Delivered work was accepted under the settings of its time and stays accepted.
      if(terminal(t))continue;
      if(t.status==='IN_REVIEW')this.reopenTask(t,reason);
      const current=this.get<Task>('task',id);
      if(requireOwnerAcceptance&&!current.parentId)current.humanAcceptance=true;
      this.put('task',current);
      this.event(w.id,'task.configurationRevalidated',{taskId:id,reason});
    }
  }

  execute(command: string, raw: unknown = {}): unknown {
    const p = obj(raw);
    const id = () => text(p.id,'id');
    const filter = () => ({workflowId:optional(p.workflowId,'workflowId'),taskId:optional(p.taskId,'taskId')});
    const reads: Record<string,RecordType> = {'workflow.list':'workflow','task.list':'task','phase.list':'phase','attempt.list':'attempt','decision.list':'decision','submission.list':'submission','check.list':'check','review.list':'review','delivery.list':'delivery','conversation.list':'conversation','event.list':'event'};
    if (reads[command]) return this.list(reads[command]!,filter());
    const getTypes: Record<string,RecordType> = {'workflow.get':'workflow','task.get':'task','phase.get':'phase','attempt.get':'attempt','decision.get':'decision','submission.get':'submission'};
    if (getTypes[command]) return this.get(getTypes[command]!,id());
    if (command === 'task.eligibility') return this.eligibility(id());
    // Trusted internal workflow composition may own an outer transaction.
    const nested=this.db.isTransaction;
    this.db.exec(nested?'SAVEPOINT domain_command':'BEGIN IMMEDIATE');
    try {
      const value = this.mutate(command,p);
      this.db.exec(nested?'RELEASE domain_command':'COMMIT');
      return value;
    } catch (e) {
      if(nested)this.db.exec('ROLLBACK TO domain_command; RELEASE domain_command');
      else this.db.exec('ROLLBACK');
      throw e;
    }
  }
  private mutate(command: string,p: Input): unknown {
    const id = () => text(p.id,'id');
    const workflow = () => this.get<Workflow>('workflow',id());
    const task = () => this.get<Task>('task',id());
    const attempt = () => this.get<Attempt>('attempt',id());
    switch(command) {
      case 'workflow.create': {
        const w: Workflow = {...base(p.id),type:choice(p.type,'type',['PLAN','REQUEST']),title:text(p.title,'title'),description:optional(p.description,'description') ?? '',humanAcceptance:bool(p.humanAcceptance,'humanAcceptance'),status:'DRAFT'};
        this.put('workflow',w,true); this.event(w.id,'workflow.created'); return w;
      }
      case 'workflow.approve': {
        const w=workflow(); this.mutable(w);
        const tasks=this.tasks(w.id);
        const chosen = p.taskIds === undefined ? tasks.filter(t => !t.parentId && t.status !== 'CANCELLED').map(t => t.id) : texts(p.taskIds,'taskIds',true);
        if (!chosen.length) fail('EMPTY_SCOPE','At least one task must be approved');
        for (const target of chosen) {
          const t=this.get<Task>('task',target);
          if (t.workflowId!==w.id || t.parentId || t.status==='CANCELLED') fail('INVALID_SCOPE','Approve top-level tasks in this workflow');
          this.validateGraph(t);
          if(!t.approved){delete w.ownerAcceptedAt;if(t.phaseId){const ph=this.get<Phase>('phase',t.phaseId);delete ph.ownerAcceptedAt;delete ph.completedAt;this.put('phase',ph);}}
          t.approved=true; this.put('task',t);
          for (const child of this.children(t)) { if (child.status!=='CANCELLED') { child.approved=true; this.put('task',child); } }
        }
        if (w.status==='DRAFT') w.status='APPROVED';
        const resumingRequest = w.status==='PAUSED' && w.type==='REQUEST' && bool(p.start,'start',true);
        if (w.type==='REQUEST' && bool(p.start,'start',true)) { this.requireOtherSettled(w.id); w.status='ACTIVE'; w.startedAt??=now(); }
        this.put('workflow',w); this.event(w.id,'workflow.approved',{taskIds:chosen,authorization:p.authorization});
        if(resumingRequest)this.event(w.id,'workflow.resume');
        this.updatePhaseAndWorkflow(w); return this.get<Workflow>('workflow',w.id);
      }
      case 'workflow.start':
      case 'workflow.resume': {
        const w=workflow(); this.mutable(w); this.requireOtherSettled(w.id);
        if (command==='workflow.resume' && w.status!=='PAUSED') fail('INVALID_STATE','Only paused work can resume');
        if (command==='workflow.start' && w.status==='PAUSED') fail('INVALID_STATE','Use explicit resume');
        if (w.type==='PLAN' && w.status!=='APPROVED' && w.status!=='PAUSED') fail('APPROVAL_REQUIRED','Plan scope must be approved');
        if (w.status==='ACTIVE') return w;
        w.status='ACTIVE'; w.startedAt??=now(); this.put('workflow',w); this.event(w.id,command); return w;
      }
      case 'workflow.pause': {
        const w=workflow(); if(w.status!=='ACTIVE') fail('INVALID_STATE','Only active workflow can pause');
        w.status='PAUSED'; this.put('workflow',w); this.event(w.id,'workflow.paused'); return w;
      }
      case 'workflow.cancel': {
        const w=workflow(); this.mutable(w);
        if(this.attempts(w.id).some(live)) fail('ACTIVE_ATTEMPT','Settle all attempts first');
        for(const t of this.tasks(w.id)) if(!terminal(t)){t.status='CANCELLED';t.cancelledAt=now();this.put('task',t);}
        this.withdrawDecisions(w.id);
        w.status='CANCELLED'; w.cancelledAt=now(); this.put('workflow',w); this.event(w.id,'workflow.cancelled',{reason:text(p.reason,'reason')}); return w;
      }
      case 'workflow.close': {
        const w=workflow(); this.mutable(w);
        if(w.type!=='REQUEST' || this.tasks(w.id).some(t=>t.approved)) fail('INVALID_STATE','Only a findings-only request can close directly');
        if(this.attempts(w.id).some(live)) fail('ACTIVE_ATTEMPT','Settle investigation first');
        if(this.list<Decision>('decision',{workflowId:w.id}).some(d=>d.status==='PENDING'))fail('OWNER_DECISION','Answer pending decisions');
        if(w.humanAcceptance){if(!bool(p.ownerAccepted,'ownerAccepted'))fail('OWNER_ACCEPTANCE_REQUIRED','Owner acceptance required');w.ownerAcceptedAt=now();this.event(w.id,'workflow.ownerAccepted',{reason:p.reason});}
        w.status='COMPLETED'; w.completedAt=now(); this.put('workflow',w); this.event(w.id,'workflow.findingsClosed',{findings:text(p.findings,'findings')}); return w;
      }
      case 'workflow.accept': {
        const w=workflow(); this.mutable(w);
        if(!w.humanAcceptance) fail('NOT_REQUIRED','Workflow does not require human acceptance');
        if(this.list<Decision>('decision',{workflowId:w.id}).some(d=>d.status==='PENDING'))fail('OWNER_DECISION','Answer pending decisions');
        if(this.undecided(w).length) fail('INCOMPLETE','Approve or remove the tasks that are not approved yet');
        const required=this.tasks(w.id).filter(t=>t.approved&&!t.parentId);
        if(!required.length||required.some(t=>t.status!=='COMPLETED')) fail('INCOMPLETE','Required tasks not complete');
        if(this.list<Phase>('phase',{workflowId:w.id}).some(ph=>required.some(t=>t.phaseId===ph.id)&&ph.humanAcceptance&&!ph.ownerAcceptedAt)) fail('INCOMPLETE','Required phase acceptance missing');
        w.ownerAcceptedAt=now(); this.put('workflow',w); this.event(w.id,'workflow.ownerAccepted',{reason:p.reason}); this.updatePhaseAndWorkflow(w); return this.get<Workflow>('workflow',w.id);
      }
      case 'workflow.conversation': {
        const w=workflow(); this.mutable(w);
        return this.put('conversation',{...base(),workflowId:w.id,role:choice(p.role,'role',['OWNER','AGENT']),content:text(p.content,'content'),evidence:p.evidence},true);
      }
      case 'phase.create': {
        const w=this.get<Workflow>('workflow',text(p.workflowId,'workflowId')); this.mutable(w);
        if(w.type!=='PLAN') fail('INVALID_SCOPE','Phases belong to plans only');
        return this.put('phase',{...base(p.id),workflowId:w.id,title:text(p.title,'title'),humanAcceptance:bool(p.humanAcceptance,'humanAcceptance')} satisfies Phase,true);
      }
      case 'phase.accept': {
        const phase=this.get<Phase>('phase',id()); const w=this.get<Workflow>('workflow',phase.workflowId); this.mutable(w);
        if(!phase.humanAcceptance) fail('NOT_REQUIRED','Phase does not require human acceptance');
        if(this.list<Decision>('decision',{workflowId:w.id}).some(d=>d.status==='PENDING'&&(!d.taskId ? !d.phaseId||d.phaseId===phase.id : this.get<Task>('task',d.taskId).phaseId===phase.id)))fail('OWNER_DECISION','Answer pending decisions');
        const required=this.tasks(w.id).filter(t=>t.phaseId===phase.id&&!t.parentId&&t.approved);
        if(!required.length||required.some(t=>t.status!=='COMPLETED')) fail('INCOMPLETE','Required tasks not complete');
        phase.ownerAcceptedAt=now(); this.put('phase',phase); this.event(w.id,'phase.ownerAccepted',{phaseId:phase.id,reason:p.reason}); this.updatePhaseAndWorkflow(w); return this.get<Phase>('phase',phase.id);
      }
      case 'task.create': {
        const w=this.get<Workflow>('workflow',text(p.workflowId,'workflowId')); this.mutable(w);
        const parentId=optional(p.parentId,'parentId');
        const parent=parentId?this.get<Task>('task',parentId):undefined;
        const phaseId=optional(p.phaseId,'phaseId') ?? parent?.phaseId;
        if(phaseId&&this.get<Phase>('phase',phaseId).workflowId!==w.id) fail('INVALID_SCOPE','Phase belongs to another workflow');
        const t: Task={...base(p.id),workflowId:w.id,parentId,phaseId,...definition(p,parent),status:'PENDING',approved:!!parent?.approved};
        if(parent) {this.checkChildScope(t,parent); this.assertSettled(parent); if(parent.status==='COMPLETED'||parent.status==='IN_REVIEW'||parent.status==='CANCELLED') fail('INVALID_STATE','Reopen parent before adding child');}
        this.validateGraph(t); this.put('task',t,true); this.event(w.id,'task.created',{taskId:t.id}); return t;
      }
      case 'task.edit': {
        const t=task(); const w=this.get<Workflow>('workflow',t.workflowId); this.mutable(w); this.assertSettled(t);
        if(terminal(t)) fail('INVALID_STATE','Reopen accepted work before editing');
        const patch=obj(p.patch); const parent=t.parentId?this.get<Task>('task',t.parentId):undefined;
        const n: Task={...t,...definition({...t,...patch},parent)};
        const material=['description','scope','deliverables','acceptanceCriteria','dependencies','executionMode','outOfScope','humanAcceptance','reviewRequirements','requiresReview','requiredDelivery','hostWorkAuthorized'] as const;
        const changed=material.some(k=>JSON.stringify(n[k])!==JSON.stringify(t[k]));
        if(t.approved&&changed&&!bool(p.ownerAuthorized,'ownerAuthorized')) fail('OWNER_AUTHORIZATION_REQUIRED','Material amendment requires explicit owner authorization');
        this.validateGraph(n);
        if(parent)this.checkChildScope(n,parent);
        for(const child of this.children(t)) this.checkChildScope(child,n);
        if(changed&&t.status==='IN_REVIEW') { n.status='IN_PROGRESS';delete n.submissionId;delete n.ownerAcceptedSubmissionId; }
        this.put('task',n); this.event(w.id,'task.edited',{taskId:t.id,before:t,ownerAuthorized:p.ownerAuthorized,reason:p.reason});
        if(n.status!==t.status)this.event(w.id,'task.reopened',{taskId:t.id,reason:'Definition changed during review'});
        return n;
      }
      case 'task.start': return this.startTask(task());
      case 'task.submit': {
        const t=task(),w=this.get<Workflow>('workflow',t.workflowId);this.mutable(w);this.assertSettled(t);
        if(t.status!=='IN_PROGRESS'||!t.approved) fail('INVALID_STATE','Approved in-progress work required');
        const kids=this.children(t).filter(c=>c.approved);
        if(t.executionMode==='DECOMPOSED'&&(!kids.length||kids.some(c=>c.status!=='COMPLETED'))) fail('INCOMPLETE','Required subtasks not accepted');
        const s: Submission={...base(p.submissionId),workflowId:t.workflowId,taskId:t.id,outcome:text(p.outcome,'outcome'),baseline:p.baseline,changes:p.changes,evidence:p.evidence,limitations:p.limitations,contributorSubmissions:kids.map(k=>k.submissionId!).filter(Boolean)};
        this.put('submission',s,true);t.status='IN_REVIEW';t.submissionId=s.id;delete t.ownerAcceptedSubmissionId;this.put('task',t);this.event(w.id,'task.submitted',{taskId:t.id,submissionId:s.id});return s;
      }
      case 'task.candidate': {
        const t=task(),s=this.current(t);if(p.submissionId!==s.id)fail('STALE_EVIDENCE','Expected current submission');
        const digest=text(p.candidateDigest,'candidateDigest');
        if(s.candidateDigest&&s.candidateDigest!==digest)fail('STALE_EVIDENCE','Candidate changed; reopen affected work');
        s.candidateDigest=digest;s.baseline=p.baseline;s.changes=p.changes;return this.put('submission',s);
      }
      case 'task.check': {
        const t=task(),s=this.current(t);
        if(p.submissionId!==s.id) fail('STALE_EVIDENCE','Expected current submission');
        const criterionId=text(p.criterionId,'criterionId');
        if(!t.acceptanceCriteria.some(c=>c.id===criterionId))fail('INVALID_CRITERION',criterionId);
        const check:Check={...base(),taskId:t.id,submissionId:s.id,criterionId,result:result(p.result),evidence:p.evidence};
        this.put('check',check,true);
        if(check.result==='FAIL') this.reopenTask(t,'Failed criterion '+criterionId);
        return check;
      }
      case 'task.review': {
        const t=task(),s=this.current(t);
        if(p.submissionId!==s.id) fail('STALE_EVIDENCE','Expected current submission');
        const a=this.get<Attempt>('attempt',text(p.attemptId,'attemptId'));
        if((t.scope.writes.length||t.requiredDelivery)&&!s.candidateDigest)fail('STALE_EVIDENCE','Capture source candidate before review');
        if(s.candidateDigest&&p.candidateDigest!==s.candidateDigest)fail('STALE_EVIDENCE','Review must identify the exact captured candidate');
        if(s.candidateDigest&&p.result==='PASS')text(p.commitMessage,'Reviewed commit message');
        if(a.taskId!==t.id||a.kind!=='verification'||a.status!=='SUCCEEDED'||a.submissionId!==s.id)fail('INVALID_REVIEW','Independent successful verification attempt required');
        const related=this.related(t);
        if(this.attempts(t.workflowId).some(x=>x.taskId&&related.has(x.taskId)&&['implementation','assistance'].includes(x.kind)&&x.profileId===a.profileId&&x.startedAt))fail('NOT_INDEPENDENT','Reviewer profile participated in implementation');
        const r:Review={...base(),taskId:t.id,submissionId:s.id,attemptId:a.id,result:result(p.result),findings:p.findings,candidateDigest:optional(p.candidateDigest,'candidateDigest'),commitMessage:optional(p.commitMessage,'commitMessage')};
        this.put('review',r,true);if(r.result==='FAIL')this.reopenTask(t,'Independent review found corrections');return r;
      }
      case 'task.delivery': {
        const t=task(),s=this.current(t);if(p.submissionId!==s.id)fail('STALE_EVIDENCE','Expected current submission');
        if(t.requiresReview&&this.list<Review>('review',{taskId:t.id}).filter(r=>r.submissionId===s.id).at(-1)?.result!=='PASS')fail('REVIEW_REQUIRED','Independent review required before delivery');
        return this.put('delivery',{...base(),taskId:t.id,submissionId:s.id,result:result(p.result),details:p.details} satisfies Delivery,true);
      }
      case 'task.ownerAccept': {
        const t=task(),s=this.current(t);if(p.submissionId!==s.id)fail('STALE_EVIDENCE','Expected current submission');
        if(!t.humanAcceptance)fail('NOT_REQUIRED','Task does not require owner acceptance');
        t.ownerAcceptedSubmissionId=s.id;this.put('task',t);this.event(t.workflowId,'task.ownerAccepted',{taskId:t.id,submissionId:s.id,reason:p.reason});return t;
      }
      case 'task.accept': {
        const t=task(),s=this.current(t);this.assertSettled(t);
        const w=this.get<Workflow>('workflow',t.workflowId);this.mutable(w);
        if(this.list<Decision>('decision',{workflowId:w.id}).some(d=>d.status==='PENDING'&&(d.taskId ? [t.id,t.parentId].includes(d.taskId) : !d.phaseId||d.phaseId===t.phaseId)))fail('OWNER_DECISION','Unanswered applicable decision');
        const checks=this.list<Check>('check',{taskId:t.id}).filter(c=>c.submissionId===s.id);
        const missing=t.acceptanceCriteria.filter(c=>checks.filter(k=>k.criterionId===c.id).at(-1)?.result!=='PASS');
        if(missing.length)fail('CHECKS_PENDING','Pending criteria: '+missing.map(c=>c.id).join(', '));
        if(t.requiresReview&&this.list<Review>('review',{taskId:t.id}).filter(r=>r.submissionId===s.id).at(-1)?.result!=='PASS')fail('REVIEW_REQUIRED','Independent review required');
        if(t.requiredDelivery&&this.list<Delivery>('delivery',{taskId:t.id}).filter(d=>d.submissionId===s.id).at(-1)?.result!=='PASS')fail('DELIVERY_PENDING','Required delivery not successful');
        if(t.humanAcceptance&&t.ownerAcceptedSubmissionId!==s.id)fail('OWNER_ACCEPTANCE_REQUIRED','Owner acceptance required');
        const prereqs=[...t.dependencies,...(t.parentId?this.get<Task>('task',t.parentId).dependencies:[])];
        if(prereqs.some(d=>this.get<Task>('task',d).status!=='COMPLETED'))fail('DEPENDENCY','Dependency no longer accepted');
        if(this.children(t).some(c=>c.approved&&c.status!=='COMPLETED'))fail('INCOMPLETE','Required subtasks not accepted');
        t.status='COMPLETED';t.completedAt=now();this.put('task',t);this.event(w.id,'task.accepted',{taskId:t.id,submissionId:s.id});this.updatePhaseAndWorkflow(w);return t;
      }
      case 'task.reopen': return this.reopenTask(task(),text(p.reason,'reason'));
      case 'task.cancel': {
        const t=task(),w=this.get<Workflow>('workflow',t.workflowId);this.mutable(w);this.assertSettled(t);
        const removed=bool(p.removeFromScope,'removeFromScope');
        // A cancelled task that is still required can only be taken out of the approved scope.
        const late=t.status==='CANCELLED'&&t.approved&&removed;
        if(terminal(t)&&!late)fail('INVALID_STATE','Cannot cancel completed/cancelled task');
        if(removed&&!bool(p.ownerAuthorized,'ownerAuthorized'))fail('OWNER_AUTHORIZATION_REQUIRED','Removing required outcome needs amendment approval');
        const reason=text(p.reason,'reason');
        if(late){
          for(const child of this.children(t))if(child.status==='CANCELLED'){child.approved=false;this.put('task',child);}
          t.approved=false;this.put('task',t);this.event(w.id,'task.removedFromScope',{taskId:t.id,reason});this.updatePhaseAndWorkflow(w);return t;
        }
        this.withdrawDecisions(w.id,new Set([t.id,...this.children(t).map(c=>c.id)]));
        for(const child of this.children(t))if(!terminal(child)){child.status='CANCELLED';child.cancelledAt=now();if(removed)child.approved=false;this.put('task',child);}
        t.status='CANCELLED';t.cancelledAt=now();if(removed)t.approved=false;this.put('task',t);this.event(w.id,'task.cancelled',{taskId:t.id,reason,removed});this.updatePhaseAndWorkflow(w);return t;
      }
      case 'attempt.create': {
        const w=this.get<Workflow>('workflow',text(p.workflowId,'workflowId'));this.mutable(w);
        const taskId=optional(p.taskId,'taskId');
        const t=taskId?this.get<Task>('task',taskId):undefined;
        if(t&&t.workflowId!==w.id)fail('INVALID_SCOPE','Attempt task is in another workflow');
        const kind=choice(p.kind,'kind',['planning','investigation','coordination','implementation','assistance','verification']);
        const profileId=text(p.profileId,'profileId');
        if(['implementation','assistance','verification'].includes(kind)&&!t)fail('INVALID_SCOPE','Execution attempt needs a task');
        if(kind==='implementation'&&t&&(t.executionMode!=='DIRECT'||t.primaryAgent!==profileId||this.attempts(w.id).some(a=>a.taskId===t.id&&a.kind==='implementation'&&live(a))))fail('INVALID_ADMISSION','Primary duplicate or wrong profile/mode');
        const requesterAttemptId=optional(p.requesterAttemptId,'requesterAttemptId');
        if(kind==='assistance') {
          if(!requesterAttemptId)fail('INVALID_ASSISTANCE','Assistance requester required');
          let requester=this.get<Attempt>('attempt',requesterAttemptId);
          const details=p.details&&typeof p.details==='object'&&!Array.isArray(p.details)?p.details as Input:{};
          const resumedId=optional(details.continuationOf,'continuationOf');
          const retryOf=optional(details.retryOf,'retryOf');
          const prior=resumedId?this.get<Attempt>('attempt',resumedId):undefined;
          const validRetry=!!prior&&retryOf===resumedId&&['FAILED','CANCELLED'].includes(prior.status)&&(requester.status==='RUNNING'||requester.status==='CANCELLED'&&requester.reason==='Yielded for specialist');
          const validContinuation=!!prior&&prior.kind==='assistance'&&(retryOf?validRetry:prior.status==='CANCELLED')&&prior.requesterAttemptId===requesterAttemptId&&prior.taskId===taskId&&prior.workflowId===w.id&&prior.profileId===profileId&&!this.attempts(w.id).some(a=>(a.details as Input|undefined)?.continuationOf===prior.id);
          if((resumedId||retryOf)&&!validContinuation)fail('INVALID_ASSISTANCE','Retry/continuation must supersede a settled, matching assistance attempt exactly once');
          if((requester.status!=='RUNNING'&&!validContinuation)||requester.taskId!==taskId||requester.workflowId!==w.id||!['implementation','assistance'].includes(requester.kind))fail('INVALID_ASSISTANCE','Requester must be active or a valid settled continuation on this task');
          for(;;) {
            if(requester.profileId===profileId)fail('ASSISTANCE_CYCLE','Repeated profile in assistance chain');
            if(!requester.requesterAttemptId)break;
            requester=this.get<Attempt>('attempt',requester.requesterAttemptId);
          }
        }
        const submissionId=kind==='verification'&&t?this.current(t).id:undefined;
        const a:Attempt={...base(p.id),workflowId:w.id,taskId,profileId,kind,status:'QUEUED',requesterAttemptId,submissionId,details:p.details};
        this.put('attempt',a,true);this.event(w.id,'attempt.queued',{attemptId:a.id,taskId});return a;
      }
      case 'attempt.start': {
        const a=attempt(),w=this.get<Workflow>('workflow',a.workflowId);this.mutable(w);this.requireOtherSettled(w.id);
        if(a.status!=='QUEUED')fail('INVALID_STATE','Attempt not queued');
        if(a.kind!=='planning'&&w.status!=='ACTIVE')fail('WORKFLOW_NOT_ACTIVE','Workflow is not active');
        if(a.kind==='planning'&&w.status==='PAUSED')fail('WORKFLOW_NOT_ACTIVE','Workflow is paused');
        if(a.taskId) {
          const t=this.get<Task>('task',a.taskId);
          if(a.kind==='implementation')this.startTask(t,a.id);
          else if(a.kind==='assistance') {
            if(t.status!=='IN_PROGRESS')fail('INVALID_STATE','Assistance requires in-progress task');
            const eligibility=this.eligibility(t.id);
            if(eligibility.reasons.some(r=>['APPROVAL_REQUIRED','WORKFLOW_NOT_ACTIVE','DEPENDENCY','OWNER_DECISION','PARENT_TERMINAL'].includes(r.code)))fail('NOT_ELIGIBLE','Assistance prerequisites are not satisfied');
          } else if(a.kind==='verification'){
            if(t.status!=='IN_REVIEW'||a.submissionId!==t.submissionId)fail('INVALID_STATE','Verification requires submitted candidate');
            if(this.eligibility(t.id).reasons.some(r=>['APPROVAL_REQUIRED','WORKFLOW_NOT_ACTIVE','DEPENDENCY','OWNER_DECISION','PARENT_TERMINAL','PARENT_APPROVAL_REQUIRED'].includes(r.code)))fail('NOT_ELIGIBLE','Verification prerequisites are not satisfied');
          }
        }
        if(a.kind==='coordination'&&this.attempts(w.id).some(o=>o.kind==='coordination'&&o.status==='RUNNING'))fail('COORDINATOR_BUSY','One coordinator session at a time');
        a.status='RUNNING';a.startedAt=now();this.put('attempt',a);this.event(w.id,'attempt.started',{attemptId:a.id,taskId:a.taskId});return a;
      }
      case 'attempt.finish': {
        const a=attempt();if(!live(a))fail('INVALID_STATE','Attempt already settled');
        const outcome=choice(p.outcome,'outcome',['SUCCEEDED','FAILED','CANCELLED']);
        if(a.status==='QUEUED'&&outcome!=='CANCELLED'&&outcome!=='FAILED')fail('INVALID_STATE','Pending attempt cannot succeed');
        a.status=outcome;a.endedAt=now();a.reason=outcome==='SUCCEEDED'?optional(p.reason,'reason'):text(p.reason,'reason');this.put('attempt',a);this.event(a.workflowId,'attempt.finished',{attemptId:a.id,taskId:a.taskId,outcome,reason:a.reason});this.updatePhaseAndWorkflow(this.get<Workflow>('workflow',a.workflowId));return a;
      }
      case 'decision.create': {
        const w=this.get<Workflow>('workflow',text(p.workflowId,'workflowId'));this.mutable(w);
        const taskId=optional(p.taskId,'taskId'),phaseId=optional(p.phaseId,'phaseId');
        if(taskId&&this.get<Task>('task',taskId).workflowId!==w.id||phaseId&&this.get<Phase>('phase',phaseId).workflowId!==w.id)fail('INVALID_SCOPE','Decision subject in another workflow');
        const choices=decisionOptions(p.options),recommendedOption=optional(p.recommendedOption,'recommendedOption');
        if(recommendedOption!==undefined&&!choices.options.includes(recommendedOption))fail('INVALID_INPUT','recommendedOption must be exactly one of the option labels: '+(choices.options.join(' | ')||'none given'));
        const d:Decision={...base(p.id),workflowId:w.id,taskId,phaseId,question:text(p.question,'question'),...choices,...(recommendedOption===undefined?{}:{recommendedOption}),recommendation:optional(p.recommendation,'recommendation'),evidence:p.evidence,status:'PENDING'};
        this.put('decision',d,true);this.event(w.id,'decision.created',{decisionId:d.id,taskId});return d;
      }
      case 'decision.answer': {
        const d=this.get<Decision>('decision',id());this.mutable(this.get<Workflow>('workflow',d.workflowId));
        if(d.status!=='PENDING')fail('INVALID_STATE',d.status==='WITHDRAWN'?'The work this question was about has been cancelled':'Decision already answered');
        d.answer=text(p.answer,'answer');d.answeredAt=now();d.status='ANSWERED';this.put('decision',d);this.event(d.workflowId,'decision.answered',{decisionId:d.id,taskId:d.taskId});this.updatePhaseAndWorkflow(this.get<Workflow>('workflow',d.workflowId));return d;
      }
      default:fail('UNKNOWN_COMMAND',command);
    }
  }
}

export { DomainError };
