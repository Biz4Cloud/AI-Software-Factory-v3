# AI Software Factory — Task Model

**Status:** Approved task model baseline for v0.3. The approved [Manifesto](Manifesto.md) and [Architecture](Architecture.md) govern this document.

## 1. Work and identity

One Factory instance manages one project, with one shared task engine for both Task Plan Execution and Work Requests. The durable model separates authorized work, execution attempts, decisions and evidence.

| Record | Purpose |
|---|---|
| Task Plan | Prepared, approved execution scope and optional phase grouping |
| Phase | Logical group of plan tasks and their completion boundary |
| Work Request | Natural-language request, investigation, owner conversation and any authorized implementation |
| Task | One independently meaningful implementation or delivery outcome |
| Subtask | One executable part of a decomposed task |
| Attempt | One planning, investigation, coordination, implementation or verification session/operation |
| Decision | A material question requiring a recorded owner answer |
| Evidence | Findings, actual changes, check results and acceptance records linked to their subject |

Use stable identities and explicit relationships. A task belongs to exactly one plan or Work Request; a subtask belongs to exactly one task. Scope and dependencies may cross project repositories. A phase is optional and belongs to a plan only. No mandatory phase for a Work Request, nested subtasks or fake tasks for planning, decisions and routine verification.

## 2. Authorization and workflow

- **Task Plan Execution:** prepare an executable interpretation of the proposed plan, resolve material gaps, obtain the owner's approval of the intended work and authority, and start explicitly. Approval covers the defined execution scope, not all future phases or arbitrary changes. Planning does not change implementation.
- **Work Request:** retain the request and relevant conversation; investigate read-only when needed, distinguish evidence from hypotheses, present options and allow redirection. A findings-only request can close without tasks. On explicit implementation authorization, create the simplest tasks matching the agreed solution, constraints and acceptance intent. A known authorized fix needs no investigative round or second approval. Preserve relevant rejected alternatives.
- For v0.3, proposals and requests may be recorded while another workflow is active, but only one workflow executes at a time. To switch, pause and settle the active workflow safely or finish it; resume explicitly. Do not introduce a second scheduler or concurrent independent workflow writes.
- Task Plan Execution and authorized Work Request tasks use identical scheduling, evidence and acceptance rules. Do not manufacture a full plan document for a Work Request.
- A workflow is finished when its authorized work and any required final acceptance are settled, or when a findings-only request is closed. A request can remain open for discussion without consuming an agent slot.

## 3. Task definition

A task definition contains only the information necessary to execute and accept the outcome:

| Field | Meaning |
|---|---|
| Identity, title and outcome | Stable ID and a concise description of the result |
| Context | Relevant documentation, agreed decisions, source and reference locations |
| Scope | Intended repository-qualified write paths and exclusive shared resources; read-only work needs no write reservation |
| Dependencies | Actual prerequisites; not an artificial sequence of unrelated tasks |
| Acceptance | Observable criteria, necessary checks and any explicitly required owner acceptance |
| Execution | DIRECT or DECOMPOSED, appropriate enabled agent profile(s), and any required host execution or other explicitly controlled operation |

All agents assigned to work may use the resources, tools and prepared services of the configured project environment without task- or agent-specific access lists, service grants or routine approvals. Intended write scope and exclusive resource reservations coordinate conflicting changes; they do not restrict ordinary resource or service access. Role responsibilities, review, project environment boundaries and explicit authorization of controlled operations remain applicable.

Subtasks define their own outcomes, intended scopes, real internal dependencies and evidence. They must collectively fit the approved parent scope and acceptance intent. Shared files, such as solution files, central package configuration and shared contracts, must be accounted for explicitly. A missing project prerequisite, capability or material scope is a blocker, not permission to work around project standards.

Prefer DIRECT when one implementation role can deliver the outcome. DECOMPOSED is for distinct responsibilities, execution contexts or useful parallelism. The decomposed parent owns the outcome and its acceptance; it does not launch duplicate implementation work. Subtasks execute directly and are accepted based on their own applicable criteria. Parent-level independent review covers the assembled result; do not mandate an additional independent review of every subtask unless applicable policy or risk requires it. Verification attempts are not subtasks merely because a different agent performs them.

## 4. Lifecycle

Tasks and subtasks use the same small persistent lifecycle.

| State | Meaning | Normal next state |
|---|---|---|
| PENDING | Defined, implementation not yet started | IN_PROGRESS |
| IN_PROGRESS | Implementation or targeted correction underway, including intervals waiting for prerequisites | IN_REVIEW |
| IN_REVIEW | Candidate output submitted for applicable checks and acceptance | COMPLETED or IN_PROGRESS |
| COMPLETED | Current outcome accepted under the approved criteria | Terminal unless explicitly reopened |
| CANCELLED | Work explicitly withdrawn, not accepted | Terminal |

An unfinished item may be cancelled through an authorized operation. A decomposed parent enters IN_PROGRESS when its first subtask starts; submission requires all required subtasks to be accepted. For a simple subtask, submission, evidence evaluation and acceptance may occur without a separate review session. DIRECT tasks do not create a child solely to start a worker. A task with no code changes can still have a genuine delivery outcome and applicable verification.

An attempt has its own lifecycle and outcome (queued, running, succeeded, failed or cancelled, with a concrete reason). A process exit code is not task acceptance. Failure, timeout or interruption does not automatically cancel a task; the engine records the attempt, preserves relevant effects and permits targeted correction or exposes a blocker. Never have two active implementation attempts for the same execution unit.

Task state is distinct from eligibility and current activity. Show actionable derived status such as READY, RUNNING, WAITING or BLOCKED, with a concrete reason and relevant attempt or prerequisite. A pending decision, pause or retry does not require another persistent task state. When an eligible task starts, the engine changes its state without a coordinator session.

## 5. Dependencies, scheduling and reservations

- Work depends on accepted prerequisites, not merely successful agent sessions. Top-level tasks may depend on other tasks; subtasks inherit applicable parent prerequisites and may depend on siblings, not on their parent's completion. Reject missing references, cycles and invalid dependency structures before admission. A phase boundary can express dependencies on required work; it is not an execution unit.
- The deterministic engine evaluates authorization, current prerequisite acceptance, enabled profiles, required resource reservations and available capacity. It admits independent work as soon as conditions permit. Source reads do not reserve paths; conflicting intended writes and exclusive shared resources do.
- Keep reservations only while they protect actual work or current evidence. Do not retain broad READ locks or completed attempts' reservations until an unrelated parent or phase closes. If waiting work still needs protection, expose its exact reason; partial changes and dependent consumers must be handled explicitly.
- Report all unmet conditions and a meaningful next action: approval/start, dependency, capacity, write conflict, missing prerequisite, owner decision, external operation, pause or failure requiring intervention. Do not spin idle coordinator sessions.
- Phase progress and completion derive from its required tasks and any expressly specified phase acceptance. Do not add synthetic phase-validation tasks or repeat already valid checks. A genuinely separate integration or delivery outcome may be a normal task.

## 6. Submission, review and acceptance

A submission identifies the outcome, relevant baseline and changes, criterion results, evidence references and outstanding limitations. Record PASS, FAIL, BLOCKED or NOT RUN honestly. Use targeted source evidence; do not hash the whole repository or ignored outputs. A reviewer must see the intended candidate, not an untracked moving target.

For Factory-produced code, independently review the relevant edits against scope, behavior and project architecture. Add Test/QA or Security Reviewer work only when the approved policy, material risk or acceptance criteria require it. Check project-owned behavior and actual integration contracts, not the internals of established libraries or external services; external readiness is connectivity and necessary authorized handshake. Reuse valid current evidence; no arbitrary repeated full regression runs.

The engine accepts when all required criteria and checks are satisfied and any explicitly required owner acceptance has been recorded. Routine acceptance needs no additional owner or coordinator approval. A reviewer finding that prevents acceptance returns the affected work for targeted correction. Preserve previous submissions and attempts; invalidate only evidence affected by the change. Unexpected edits block affected acceptance until corrected or resolved; do not silently revert or attribute ambiguous concurrent edits to an agent.

## 7. Decisions, amendments and recovery

A decision is linked to the affected work and records the concrete question, relevant evidence, options, recommendation and answer. Ask only for material decisions not already authorized. Waiting on an applicable decision prevents the affected work from proceeding; unrelated authorized work remains eligible. A comment, suggestion or agent assertion cannot count as owner authorization. Apply an answer only within its recorded scope.

An owner-approved amendment changes only the affected plan or request scope. Keep stable identities and prior execution records. Stop or settle affected active attempts before changing their definitions. Cancel, replace or add tasks only as necessary; cancellation does not satisfy prerequisites, and affected dependencies must be resolved explicitly. Unchanged accepted work and authorization remain valid.

During active work, reopen an accepted item explicitly only when a concrete defect or invalidated evidence means its approved outcome is no longer satisfied. In-scope correction does not require a new owner decision. Record the reason, preserve the prior acceptance, and block consumers that actually require current acceptance. Revisit completed downstream work only where its evidence or outcome is affected. Completed workflow history stays intact; later maintenance normally becomes a new Work Request, not a rewrite of old completion records.

Pause stops new admissions; stop/restart reconciles actual executions and reservations. Preserve partial edits and external effects, identify unresolved work, and prevent conflicting or dependent edits until the affected state is resolved. Never claim automatic rollback or completion from a restart. Automatic retries are bounded and reason-based; show the blocker when further progress requires an operator. Concrete recovery and source-control mechanics belong to the Execution Model.

## 8. Records and time

Keep comments, decisions, submissions, check results, attempt outcomes and lifecycle transitions linked to their subjects. A later session must be able to understand the current state and relevant history without reading the entire project log. This operational history is distinct from revision diaries in project documentation.

Use actual timestamps to report each task, subtask and phase's elapsed time from start to completion/current time, including waiting. Show not-yet-started queue time separately. Record planning, investigation and coordinator effort, active implementation/review effort, external waits, resource/capacity waits, pauses, owner waits and failed attempts. Summed parallel worker time is not wall-clock elapsed time; report both and account for overlapping intervals without double-counting wall time. Completed work remains historically measurable after an amendment.

The engine owns all durable transitions and scheduling decisions. Agents submit observations, proposed work, decisions and evidence through Task MCP. CLI and extension expose the same state and explanations. Concrete tool schemas, storage schema, execution mechanics and UI design belong to the following design documents, not a second task-state model.
