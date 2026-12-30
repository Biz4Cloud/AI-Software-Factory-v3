# AI Software Factory — Task Model

**Status:** Approved task model baseline for v0.3. Changes to approved task model decisions require an explicit owner decision. The approved [Manifesto](Manifesto.md) and [Architecture](Architecture.md) govern this document.

## 1. Work and identity

One Factory instance manages one project, with one shared task engine for both Task Plan Execution and Work Requests. The durable model separates authorized work, execution attempts, decisions and evidence.

| Record | Purpose |
|---|---|
| Task Plan | Prepared, approved execution scope and optional phase grouping |
| Phase | Logical group of plan tasks and their completion boundary |
| Work Request | Natural-language request, investigation, owner conversation and any authorized implementation |
| Task | One independently meaningful implementation or delivery outcome |
| Subtask | One executable part of a decomposed task |
| Attempt | One planning, investigation, coordination, implementation, assistance or verification session/operation |
| Decision | A material question requiring a recorded owner answer |
| Evidence | Findings, actual changes, check results and acceptance records linked to their subject |

Use stable identities and explicit relationships. A task belongs to exactly one plan or Work Request; a subtask belongs to exactly one task. Scope and dependencies may cross project repositories. A phase is optional and belongs to a plan only. No mandatory phase for a Work Request, nested subtasks or fake tasks for planning, decisions and routine verification.

## 2. Authorization and workflow

- **Task Plan Execution:** prepare an executable interpretation of the proposed plan, resolve material gaps, obtain the owner's approval of the intended work and authority, and start explicitly. Approval covers the defined execution scope, not all future phases or arbitrary changes. Planning does not change implementation.
- **Work Request:** retain the request and relevant conversation; investigate read-only when needed, distinguish evidence from hypotheses, present options and allow redirection. A findings-only request can close without tasks. On explicit implementation authorization, create the simplest tasks matching the agreed solution, constraints and acceptance intent. A known authorized fix needs no investigative round or second approval. Preserve relevant rejected alternatives.
- For v0.3, proposals and requests may be recorded while another workflow is active, but only one workflow executes at a time. To switch, pause and settle the active workflow safely or finish it; resume explicitly. Do not introduce a second scheduler or concurrent independent workflow writes.
- Task Plan Execution and authorized Work Request tasks use identical scheduling, evidence and acceptance rules. Do not manufacture a full plan document for a Work Request.
- A workflow completes successfully when all currently required authorized work and any required final acceptance are satisfied, or when a findings-only request is closed with its findings. An owner may instead terminate unfinished work explicitly; termination is not successful completion. A request can remain open for discussion without consuming an agent slot.

## 3. Task definition

A task definition contains only the information necessary to execute and accept the outcome:

| Field | Required | Meaning |
|---|---|---|
| Task ID | Yes | Stable unique identity, generated if necessary |
| Title | Yes | Concise task name |
| Description | Yes | Work to be done and its purpose |
| References | No | Relevant documents, designs, agreed decisions and example/source locations |
| Scope | Yes | Intended work boundaries, repository-qualified write paths and genuine exclusive shared resources; no write reservation for read-only work |
| Out of Scope | No | Explicit exclusions when useful to prevent ambiguity |
| Deliverables | Yes | Concrete outputs to be delivered |
| Acceptance Criteria | Yes | Observable conditions that determine whether the delivered outcome is acceptable |
| Dependencies | No | Actual blocking prerequisites, not an artificial sequence |
| Execution Mode | Yes | DIRECT or DECOMPOSED |
| Primary Agent | Yes | Enabled agent profile responsible for the task outcome; may be assigned during planning before execution |
| Contributing Agents | No | Optional additional enabled profiles for specialist contributions; assistance may also be requested during execution |
| Review Requirements | No | Additional or specific checks beyond applicable project review policy |
| Human Acceptance | No | Additional explicit owner acceptance requirement; defaults to false unless required by project policy |

Definition fields describe the work, delivery and acceptance, not agent permissions. Applicable project-level standards are inherited rather than copied into every task. Do not impose arbitrary counts of tests, regression runs or subtasks. Required checks derive from actual acceptance criteria and project policy. Agent model and system prompt are profile settings, not task-definition fields. Record any necessary authorization for host work or other explicitly controlled operations with the authorized work. The engine may generate IDs, assign profiles and supply defaults when preparing an executable task; the owner need not manually fill in every field.

All agents assigned to work may use the resources, tools and prepared services of the configured project environment without task- or agent-specific access lists, service grants or routine approvals. Intended write scope and exclusive resource reservations coordinate conflicting changes; they do not restrict ordinary resource or service access. Role responsibilities, review, project environment boundaries and explicit authorization of controlled operations remain applicable.

Subtasks define their own outcomes, intended scopes, real internal dependencies and evidence. They must collectively fit the approved parent scope and acceptance intent. Shared files, such as solution files, central package configuration and shared contracts, must be accounted for explicitly. A missing project prerequisite, capability or material scope is a blocker, not permission to work around project standards.

Prefer DIRECT for one coherent delivery outcome, even when the primary agent needs specialist assistance. DECOMPOSED is for genuinely distinct deliverables, execution contexts or useful parallelism. The decomposed parent owns the outcome and its acceptance; it does not launch duplicate implementation work. Subtasks execute directly and are accepted based on their own applicable criteria. Parent-level independent review covers the assembled result; do not mandate an additional independent review of every subtask unless applicable policy or risk requires it. Verification attempts are not subtasks merely because a different agent performs them.

### Agent collaboration and assistance

- Each executable task or subtask has one primary agent responsible for the complete outcome. Multiple contributing agents may participate under the same task identity. For a decomposed parent, responsibility for the assembled outcome does not imply an extra implementation session.
- Planned contributors and agents requested during execution use existing enabled project profiles. Assistance is a collaboration mechanism, not a new agent role, execution mode or mandatory subtask.
- An active agent can request specialist assistance directly through Task MCP, specifying an appropriate enabled profile, the problem, relevant context, desired result and intended write scope if changes are needed. The engine validates and schedules a distinct assistance attempt under the same task or subtask, without a coordinator session or owner approval for ordinary in-scope assistance.
- A contributor may advise, investigate or implement in scope according to its role. Its result and relevant edits are reported to the requesting agent, who integrates them and remains accountable for the submitted outcome. Contributors do not independently accept their own implementation or replace required independent review.
- Parallel contributions coordinate intended conflicting writes and exclusive resources at the attempt level, including contributions within a single task. Reading remains unrestricted. The primary agent can continue independent work while waiting. A waiting requester must not retain the capacity or conflicting reservation needed by its helper indefinitely. Arrange safe suspension or transfer/release of the relevant reservation after the requester can no longer write to the conflicting scope; preserve partial work and resume from its actual state. The runtime must allow progress or expose the concrete blocker.
- Escalate to the coordinator only when semantic judgment is needed, such as meaningful decomposition, scope changes, unresolved technical disagreements or a necessary owner decision. The coordinator proposes material scope changes; only the owner authorizes them. Routine assistance does not change the approved task scope.
- Record requester, assigned contributor, requested result, attempt outcome and elapsed time. Do not create artificial task progress from assistance sessions. Avoid circular or unproductive assistance chains; report a blocker when the request cannot be fulfilled.

## 4. Lifecycle

Tasks and subtasks use the same small persistent lifecycle.

| State | Meaning | Normal next state |
|---|---|---|
| PENDING | Defined, implementation not yet started | IN_PROGRESS |
| IN_PROGRESS | Implementation or targeted correction underway, including intervals waiting for prerequisites | IN_REVIEW |
| IN_REVIEW | Candidate output submitted for applicable checks and acceptance | COMPLETED or IN_PROGRESS |
| COMPLETED | Current outcome accepted under the approved criteria | Terminal unless explicitly reopened |
| CANCELLED | Work explicitly withdrawn, not accepted | Terminal |

An unfinished item may be cancelled through an authorized operation after its active attempts are settled; cancellation never constitutes acceptance. Cancelling withdraws the open questions about that work. A task cancelled without an amendment stays required and keeps its workflow open; the owner can still remove it from the scope afterwards. A decomposed parent enters IN_PROGRESS when its first subtask starts; submission requires all required subtasks to be accepted. The engine assembles their current submissions and applicable parent-level checks without starting a redundant implementation session; semantic judgment is requested only if needed. For a simple subtask, submission, evidence evaluation and acceptance may occur without a separate review session. Before submitting an outcome, settle all relevant contributing attempts and integrate their results; do not accept a moving candidate. DIRECT tasks do not create a child solely to start a worker. A task with no code changes can still have a genuine delivery outcome and applicable verification.

An attempt has its own lifecycle and outcome (queued, running, succeeded, failed or cancelled, with a concrete reason). A process exit code is not task acceptance. Failure, timeout or interruption does not automatically cancel a task; the engine records the attempt, preserves relevant effects and permits targeted correction or exposes a blocker. Never launch duplicate primary implementation attempts for the same execution unit. Distinct contributing attempts may run concurrently under that unit when their work is compatible.

Task state is distinct from eligibility and current activity. Show actionable derived status such as READY, RUNNING, WAITING or BLOCKED, with a concrete reason and relevant attempt or prerequisite. A pending decision, pause or retry does not require another persistent task state. When an eligible task starts, the engine changes its state without a coordinator session.

## 5. Dependencies, scheduling and reservations

- Work depends on accepted prerequisites, not merely successful agent sessions. Top-level tasks may depend on other tasks; subtasks inherit applicable parent prerequisites and may depend on siblings, not on their parent's completion. Reject missing references, cycles and invalid dependency structures before admission. A phase boundary can express dependencies on required work; it is not an execution unit.
- The deterministic engine evaluates authorization, current prerequisite acceptance, enabled profiles, required resource reservations and available capacity. It admits independent work as soon as conditions permit. Source reads do not reserve paths; conflicting intended writes and exclusive shared resources do.
- Keep reservations only while they protect actual work or current evidence. Do not retain broad READ locks or completed attempts' reservations until an unrelated parent or phase closes. If waiting work still needs protection, expose its exact reason; partial changes and dependent consumers must be handled explicitly.
- Report all unmet conditions and a meaningful next action: approval/start, dependency, capacity, write conflict, missing prerequisite, owner decision, external operation, pause or failure requiring intervention. Do not spin idle coordinator sessions.
- Phase progress and completion derive from its currently required tasks and any expressly specified phase acceptance. Record required phase or workflow owner acceptance against that phase or workflow using the same acceptance mechanism, without manufacturing a task. A cancelled task does not count as completed. Only an approved scope amendment may remove a required outcome or substitute a replacement. A plan does not complete while it has top-level tasks that the owner has neither approved nor removed, so later phases can be approved one after another; the owner can also finish the plan without them. Do not add synthetic phase-validation tasks or repeat already valid checks. A genuinely separate integration or delivery outcome may be a normal task.

## 6. Submission, review and acceptance

A submission identifies the outcome, relevant baseline and changes, criterion results, evidence references and outstanding limitations. Record PASS, FAIL, BLOCKED or NOT RUN honestly. Use targeted source evidence; do not hash the whole repository or ignored outputs. A reviewer must see the intended candidate, not an untracked moving target.

For Factory-produced code, independently review the relevant edits against scope, behavior and project architecture at the task outcome level, covering all contributing changes. A reviewer of that output must not have implemented those changes. Add Test/QA or Security Reviewer work only when the approved policy, material risk or acceptance criteria require it. Check project-owned behavior and actual integration contracts, not the internals of established libraries or external services; external readiness is connectivity and necessary authorized handshake. Reuse valid current evidence; no arbitrary repeated full regression runs. A third identical full regression after two clean runs requires concrete justification.

The engine accepts when all required criteria and checks are satisfied, all applicable required delivery operations (including commit/push where required) have succeeded, and any explicitly required owner acceptance has been recorded. A delivery operation pending or blocked keeps the task in IN_REVIEW; do not rerun accepted evidence merely to retry delivery. Routine acceptance needs no additional owner or coordinator approval. A reviewer finding or failed required check that prevents acceptance returns the affected work to IN_PROGRESS for targeted correction. Missing required evidence leaves acceptance pending with an explicit reason; it is not a pass. Preserve previous submissions and attempts; invalidate only evidence affected by the change. Unexpected edits block affected acceptance until corrected or resolved; do not silently revert or attribute ambiguous concurrent edits to an agent. A file that a task changed outside its planned write scope is submitted, reviewed and committed with the task; an approval must name each such file and say why the task needs it. Files within the scope of approved work that ran at the same time belong to that work. When tasks that ran at the same time changed the same such file, the first submitted result takes it along. Staging has no effect: the working copy is what is reviewed and committed. Only a changed file that already had changes before Factory work touched it, or that lies in a repository in which the task plans no change, stops the submission. The owner resolves these by undoing them, by requesting a correction or by keeping them with a reason; kept files are not part of the task's change.

## 7. Decisions, amendments and recovery

A decision is linked to the affected work and records the concrete question, relevant evidence, options, recommendation and answer. Ask only for material decisions not already authorized. Waiting on an applicable decision prevents the affected work from proceeding; unrelated authorized work remains eligible. A comment, suggestion or agent assertion cannot count as owner authorization. Apply an answer only within its recorded scope.

An owner-approved amendment changes only the affected plan or request scope. Keep stable identities and prior execution records. Stop or settle affected active attempts before changing their definitions. Cancel, replace or add tasks only as necessary; cancellation does not satisfy prerequisites, and affected dependencies must be resolved explicitly. Unchanged accepted work and authorization remain valid.

During active work, reopen an accepted item explicitly to IN_PROGRESS when a concrete defect or invalidated evidence means its approved outcome is no longer satisfied. In-scope correction does not require a new owner decision; changing the approved acceptance criteria does. Record the reason, preserve the prior acceptance, and block consumers that actually require current acceptance. If a required subtask is reopened, the parent must return to IN_PROGRESS if submitted or accepted; affected phase completion is recalculated. An assembled parent result that was sent back is not submitted again until a subtask or the parent's definition has changed; the owner chooses the subtask to correct. A settings change leaves completed tasks accepted and revalidates only unfinished ones. An unchanged sibling stays accepted. Revisit completed downstream work only where its evidence or outcome is affected. Completed workflow history stays intact; later maintenance normally becomes a new Work Request, not a rewrite of old completion records.

Pause stops new admissions; stop/restart reconciles actual executions and reservations. Preserve partial edits and external effects, identify unresolved work, and prevent conflicting or dependent edits until the affected state is resolved. Never claim automatic rollback or completion from a restart. Automatic retries are bounded and reason-based; show the blocker when further progress requires an operator. Concrete recovery and source-control mechanics belong to the Execution Model.

## 8. Records and time

Keep task definitions separate from runtime records: status, subtasks, actual participants and assistance requests, attempts, comments, decisions, issues, observed changed files, submissions, verification results, review findings, completion summaries and timestamps. Link relevant records to their subjects. A later session must be able to understand the current state and relevant history without reading the entire project log. This operational history is distinct from revision diaries in project documentation.

Use actual timestamps to report each task, subtask and phase's elapsed time from start to completion/current time, including waiting. Show not-yet-started queue time separately. Record planning, investigation and coordinator effort, primary implementation, assistance and review effort, external waits, resource/capacity waits, pauses, owner waits and failed attempts. Summed parallel worker time is not wall-clock elapsed time; report both and account for overlapping intervals without double-counting wall time. Completed work remains historically measurable after an amendment.

The engine owns all durable transitions and scheduling decisions. Agents submit observations, proposed work, decisions and evidence through Task MCP. CLI and extension expose the same state and explanations. Concrete tool schemas, storage schema, execution mechanics and UI design belong to the following design documents, not a second task-state model.
