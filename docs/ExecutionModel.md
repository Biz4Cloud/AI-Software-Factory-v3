# AI Software Factory — Execution Model

**Status:** Approved execution model baseline for v0.3. Changes to approved execution decisions require an explicit owner decision. Governed by the approved [Manifesto](Manifesto.md), [Architecture](Architecture.md) and [Task Model](TaskModel.md).

## 1. Runtime and project configuration

One local engine process owns the dedicated project's SQLite database and all task transitions. The CLI and VS Code extension use the same engine commands; the Task MCP endpoint exposes agent operations on that engine. No distributed scheduler, additional database, native sandbox or separate message broker.

Before starting, the owner supplies the data home, project and reference repositories, approved source baselines, configured agent profiles, development tools and worker image, applicable services and credential references. The data home is outside project repositories. A short startup check verifies required configuration and available runtime capabilities; task-specific checks run only when relevant. Missing infrastructure is reported, not installed or repaired by Factory.

| Configuration | Purpose |
|---|---|
| Repositories | Identity, local path, reference baseline and applicable Git/delivery policy |
| Environments and services | Prepared endpoints, environment, credential references and consuming configuration keys |
| Execution | Worker image, concurrent worker capacity (default 10, configurable) and practical session/operation deadlines |
| Agent profiles | Role type, name, description, responsibilities, full system prompt, model, skills, tool preferences, execution context and limits |
| Project policy | Applicable review, delivery, language and authorized execution rules |

Use the same configured project environment for all ordinary agents. No task/agent service allowlists, resource grants or per-task credential approval. Keep production and development/test environments distinct. Ordinary profile, model, prompt, skills, limit and capacity changes affect subsequent launches only; do not silently change an active session's instructions or environment. A reduced capacity limits new admissions without terminating running attempts. Changes to repository paths or approved source baselines, shared service environments or material review/delivery policy require affected work to pause and settle safely before application. Revalidate only affected prerequisites, current evidence and approved scope/authority; apply the existing amendment rule when necessary. Unrelated eligible work remains unaffected.

## 2. Execution contexts and admission

| Context | Execution |
|---|---|
| Planning | Claude Code on host, read-only project work, explicit planning request |
| Coordinator | Claude Code on host, semantic task decisions only, no source implementation |
| Implementation / assistance | Claude Code in Linux containers on Docker; shared writable project source for implementing roles |
| Investigation / verification | Appropriate host or container context; no implementation changes, separate temporary outputs |
| Authorized host work | Ordinary local user, only when host-native build/device/GPU/delivery work requires it and is approved |

Start a fresh worker container for each launched container attempt, including resumed work; retain the shared workspace and appropriate reusable project dependency/build caches. Remove settled managed containers without clearing those caches or the source. Preserve provider session artifacts outside source control where required for supported continuation. Docker uses ordinary project mounts, read-only reference mounts and a configured route to prepared services and the host Task MCP endpoint. No privileged containers, Docker control socket or broad host-directory mounts for ordinary workers. The host is not a sandbox; enforce role/task responsibilities through instructions and review, and use simple read-only context where applicable. Allow normal project tools and dependencies; dependency restore and project-local build outputs are ordinary development, not infrastructure provisioning.

The engine admits eligible work using approved scope, accepted dependencies, enabled profile, compatible write reservations and configured capacity. All implementation, assistance, investigation and verification attempts, including authorized host worker attempts, consume worker slots regardless of execution context; planning and coordination are separately measured host sessions, not disguised worker slots. A coordinator is single-flight. Investigation and planning are explicitly requested; they must not bypass the one-active-workflow rule. Default worker capacity is 10 concurrent worker attempts, configurable without a fixed product-level ceiling. This is an admission ceiling, not a target; launch only useful eligible work. Do not introduce per-role worker quotas or automatic resource-throttling policies by default. Show the actual queue and reason whenever work is not admitted.

## 3. Agent sessions and context

The Claude Code runner uses the selected profile's model and full editable system prompt, relevant assigned skills, the task/request and applicable project references, and minimal separate engine protocol context. Preserve the effective Factory-supplied instructions and profile settings used for an attempt. Preview them without secrets. Do not load every project document, every skill or the complete operational history by default; do not overwrite an owner's role prompt with hidden duplicate instructions.

- Planning reads only the necessary project inputs and proposes the executable task structure. Missing material decisions become explicit questions; the agent does not implement during planning.
- Implementation starts with the task definition, actual relevant source state, preceding decisions, applicable evidence and open findings. A correction receives the failed criterion and current affected changes, not a fresh full-project assignment.
- Work Request investigation retains the relevant conversation, facts, hypotheses, rejected alternatives and direction. Continue the provider conversation where supported; otherwise construct focused context from engine records. A discussion does not authorize source writes.
- Retain a short continuation record when an agent must yield, is interrupted or reaches a boundary: completed work, outstanding work, relevant paths, evidence and reason. Prefer resuming an applicable provider session when supported and still valid; otherwise start a focused new session. Provider session state is a convenience, not the task database. Never assume an unavailable session can be resumed.

Each separately launched attempt has a stable identity, execution role and subject. Record launch time, assigned profile/model, environment, intended writes, process/container identity, provider session reference when available, last meaningful activity, exit outcome and evidence. A successful agent exit does not imply a task submission or acceptance.

## 4. Task MCP and coordination

Expose a small set of task-oriented actions through Task MCP using the same domain services as CLI, without a separate agent messaging system: read current work/context, report progress/findings, request assistance, submit candidate evidence, report blockers, propose decomposition or amendment where applicable, request an owner decision and submit review results. The engine validates identity, role/action authority and current lifecycle. Agents cannot mark arbitrary tasks accepted, override decisions or bypass scheduling. This is task-protocol integrity, not a service-access permission system.

Use one engine-managed local command interface and Task MCP endpoint reachable from configured worker containers. Identify attempts with short-lived session credentials; do not place them in project documents or logs. Keep control endpoints local to this development machine and its worker connectivity, not a public service. Command handling is bounded and returns structured results; filesystem work, model processes and remote calls run outside the engine's responsive scheduling/command loop.

| Event | Handling |
|---|---|
| Task eligible, slot free, dependency accepted, attempt exited | Engine updates state and schedules deterministically |
| Ordinary in-scope assistance request | Engine admits the requested enabled specialist; no coordinator |
| Required checks pass / fail with clear correction | Engine performs remaining approved delivery and acceptance, or routes the finding directly to the responsible implementation agent |
| Material semantic ambiguity, unresolved review conflict, meaningful decomposition | Coordinator receives focused unresolved issue |
| Owner decision required | Record the concrete question, expose it immediately, settle affected sessions with continuation context and release their capacity; unrelated work continues |
| Owner answer | Apply the recorded authorization; launch only necessary affected work |

Coordinator sessions are event-driven and receive only the actionable unresolved items and relevant task context. Persist semantic work before launch; mark it resolved only when the corresponding result/decision is recorded. Coalesce related pending items. A successful exit without addressing the issue is not progress; a failed, timed-out or nonproductive session is visible and may retry only for a concrete reason within configured limits. Stop automatic retry when intervention is needed. No heartbeat-driven coordinator polling, full-plan rescans or repeated sessions waiting for a human.

## 5. Multi-agent work and reservations

One primary agent owns an executable task/subtask's result. Directly requested contributors use existing enabled profiles and separate attempts under the same subject. Assistance records carry the requester, desired result, context, intended edits if any and returned findings/changes; no new task or Support Agent role.

The engine reserves only declared conflicting write paths and genuine exclusive resources before a writing attempt starts. Normalize repository identity and paths so equal, ancestor and descendant paths conflict consistently on the host. A parent scope is a work boundary, not a permanent reservation over all its children. Read access never takes a repository-wide lock. Build/test artifacts and shared caches are not source write scopes; reserve a specific shared tool/output resource only if it genuinely cannot be used concurrently.

A contributor can run in parallel on compatible work. For a conflicting contribution, settle the requester's relevant writes before transferring the reservation. If the primary agent has no useful work while waiting for a helper, record a continuation, stop or yield its supervised execution safely and release its worker slot; admit the helper according to ordinary capacity. Never pretend a live process has stopped writing or grant its paths to another writer merely because its task says WAITING. Resume the primary agent with the returned result and current source state. Preserve partial edits while transferring ownership; a helper working on those edits is an explicit continuation under the same task.

An attempt may declare further intended paths within approved task scope before conflicting work begins; the engine updates coordination or waits. This is not permission to access files. A single project file outside the planned paths that turns out to be needed does not stop the work; the independent review decides on it. Material task-scope expansion requires the Task Model's amendment rule. Never authorize it through a reservation or assistance request.

Release attempt reservations after its writing activity has ceased and no actual protection is needed. During review protect the specific candidate from conflicting admitted writes only as needed; if it changes, affected evidence becomes stale. Another writer of the same paths therefore waits with a visible reason until the result is accepted or sent back, unless the result itself depends on that work. Do not retain broad reservations until a parent, phase or owner acceptance finishes. Unresolved partial changes may need targeted protection, but expose the affected paths and reason and allow their authorized correction; do not block unrelated work. Avoid cycles in assistance/resource waits by yielding or sequencing work; surface a concrete blocker if no safe admission is possible.

## 6. Shared workspace, evidence and Git

Operate directly in the approved project repositories. Use the owner-approved source baseline. Prefer a clean source working tree at intake; if pre-existing changes exist, ask the owner to settle or explicitly include them in the baseline. Existing unrelated changes must not be included in Factory commits. Do not require a fresh baseline approval for each task. Preserve ignored dependency/build outputs. No mandatory task branches, worktrees, per-task clones or repository-wide cleanup.

Collect relevant Git status/diffs and targeted evidence at attempt boundaries and candidate submission/review, off the engine command loop. Include relevant untracked source files; exclude ignored/generated artifacts unless explicitly part of the deliverable. Store observed baseline and candidate changes, criterion results and evidence references in the data home. Never recursively read/hash dependency trees or scan the entire project each scheduling cycle. Distinguish observed changes from confirmed authorship; overlapping external or unexpected edits are findings, not proof of who made them.

A submission settles contributing writes and identifies the candidate. Independent review checks actual relevant edits, including scope and project standards; Test/QA and Security Reviewer participate as required. Reuse evidence for unchanged relevant content. A change to a candidate or its relevant prerequisite invalidates only affected checks. Standard build and application tests verify project-owned behavior; external service readiness is at most connectivity and necessary authorized handshake.

Git follows the repository's approved policy. Use its approved active branch; do not automatically create branches. Default delivery for source-changing work is one commit per completed task outcome per affected repository, not per subtask or assistance attempt. Automatic push after the task commit is the default, configurable by project repository policy; push only to the approved remote and branch, consistent with delivery/production authority. If pushing triggers a production release, it requires explicit release and target authorization; the automatic push default does not override that rule. A local-only or explicitly different repository policy takes precedence.

The independent Code Reviewer approves the exact reviewed candidate, commit contents and message; the engine performs Git operations without an extra coordinator or implementation session. For non-code deliverables use the applicable independent verification policy. Do not commit failed or unreviewed changes. After required pre-delivery review and checks, the engine verifies that the candidate is still current, serializes mutations per repository, commits the explicitly approved paths and pushes if configured. Ordinarily this follows any required owner acceptance. Where a commit/push is necessary to obtain required CI, staging or owner acceptance evidence, the approved non-production delivery may happen after pre-delivery review and before those remaining checks. The task stays IN_REVIEW until all required evidence, owner acceptance and delivery operations succeed. A failed criterion requiring source correction still returns the task to IN_PROGRESS; correct and re-review the affected changes without rewriting previously delivered commits. Expose a failed commit/push as pending/blocked rather than rerunning successful development or review. Unchanged valid review evidence can be reused for delivery retry.

Never stage all shared workspace changes indiscriminately. Protect reviewed paths against concurrent admitted writers during the final candidate check and commit. Preserve pre-existing unrelated staged changes or block delivery if they cannot be safely excluded. What an agent staged within its change does not block anything. Do not commit other agents' incomplete work, secrets or generated artifacts. If one file contains inseparable changes from different outcomes, settle and review them together before a shared commit, record its association with the affected tasks and do not create duplicate or empty commits merely to satisfy the default task-level cadence. Implementing agents do not stage, commit or push independently of this reviewed delivery flow. Do not push to unapproved remotes, rewrite history or discard changes.

Record delivery intent and results per repository, including the reviewed candidate, resulting commit identity and push target/result. If a delivery operation is interrupted, inspect the actual repository and remote state before repeating it; do not create duplicate commits or force-push to resolve uncertainty. For multi-repository work, a failure after one repository has committed or pushed preserves that result and exposes the remaining failure; retry only the affected operation. There is no automatic cross-repository rollback.

## 7. Credentials and external operations

Project service definitions identify endpoints, environments, credential references and expected application/tool configuration keys. Resolve values through the configured environment credential mechanism (for example Windows Credential Manager) at actual consumer execution. Inject through the supported tool/application mechanism rather than adding secret values to model context or source. Do not print or persist credential values; redact known secret values from captured output where possible. A leaked value is a security finding, not a claim that redaction guarantees secrecy. Ordinary service access is shared project-level configuration, not a task grant.

External services and toolchains are prepared by the owner. Workers implement adapters, restore normal dependencies and run application checks. Do not install host infrastructure, provision accounts or test established service internals. Missing connectivity or credentials produce a targeted blocker; do not retry indefinitely or reconfigure the service.

For external builds/deployments record provider, operation reference, target and actual status. Once submitted, release the worker slot when no active work remains. Observe completion through bounded status checks using the project's configured provider tooling, not an LLM session repeatedly polling. Preserve the operation reference across restart; do not submit duplicate external jobs on uncertain completion. Production deployment requires explicit release/target authorization; routine authorized delivery does not require per-command approval.

## 8. Process supervision and restart

Before launch, persist the attempt and admission/reservation intent. Launch only engine-owned processes/containers; record real identities and label managed containers with instance/attempt identity. Reconcile the launch result even if a process exits immediately. Supervise stdout/stderr, liveness, exit and configurable session/operation deadlines independently of task state. Avoid a fixed short timeout such as fifteen minutes for all agent sessions; allow useful long-running work within its configured limits and expose elapsed time and activity. Stream bounded diagnostic logs and meaningful activity; a long-running valid command is not failure just because it emits no text. Apply process/tree and container termination appropriate to the supported host; no custom native helper is assumed.

| Operator action | Behavior |
|---|---|
| Pause | Stop new admissions for the workflow, including new review, delivery or assistance operations; by default let already active work reach a safe completion or continuation point, or explicitly interrupt it if requested; persist any results and expose settling state |
| Resume | Read current unresolved work and re-enable admissions; no restart of accepted tasks |
| Stop | Stop admissions, settle/terminate managed local executions and persist unresolved effects; engine shuts down only after recording status |
| Emergency stop | Terminate managed work as far as possible, preserve evidence and mark uncertain effects for reconciliation |
| Restart | Reconcile actual in-flight attempts and resources before admitting related writes; retain accepted history |

Enforce one live runtime per data home. On restart identify engine-owned survivors using recorded ownership and process identity, not a process name or stale PID alone. Settle or terminate orphaned local writers before releasing their reservations. Do not treat a missing process as evidence of success. If ownership or termination cannot be established, report the affected blocker instead of admitting a conflicting writer. External operations may continue after a stop; resume observation by operation reference. No promise of source rollback or external side-effect reversal.

For interrupted or failed implementation preserve actual source changes and the last useful evidence. Restart from the current state with focused correction, not a clean workspace by default. Retry only known transient failures or concrete correctable findings. Default to at most two automatic retries after the initial failed attempt for a given transient failure; configurable bounds persist across restarts. Repeated identical failures without progress stop earlier when further retry has no concrete justification. Review findings return directly to the responsible agent for targeted correction; escalate only an unresolved semantic issue. Do not restart a full build/test sequence merely because one applicable step failed. The engine exposes failure reason, last activity, remaining work and next action to the operator.

## 9. Timing, diagnostics and implementation boundaries

Record lifecycle timestamps for tasks, subtasks, phases and workflows, plus each attempt's queue/start/end and process/context activity. Report actual window elapsed and summed agent effort separately, including overlapping primary/contributor/verification sessions. Distinguish planning, coordination, investigation, implementation, review, owner waits, external waits, capacity/reservation waits, pauses and rework. Overlapping intervals are not additive wall time; calculate union/overlap from timestamps rather than subtracting summed waits from elapsed time.

Keep commands/status responsive while agents, Docker operations, Git evidence or remote jobs run. Show last activity and actionable blocking reason without an LLM diagnostic session. Store locally inspectable agent session messages and available tool-call records, errors, logs, submissions, decisions and current context durably. Bound diagnostic output and retention without silently losing decision/evidence records because logs are rotated. Do not assume access to provider-internal reasoning or unreported tool events.

No dynamic CPU/RAM scheduler, elaborate priority optimization, automatic merge/conflict-resolution platform, per-task sandbox, general deadlock-resolution engine, automatic model substitution or complex token-budget management is required. The implementation plan defines the minimal concrete Task MCP schemas, process controls and provider integration against the installed Claude Code/Docker and host OS capabilities. Prefer supported commands and ordinary process/container supervision; verify actual resume, logging and shutdown behavior rather than assume provider features. Precise CLI and extension interactions belong to Operator Experience. Validate useful Task Plan and Work Request execution in a prepared project, direct assistance with constrained capacity, and a representative interruption/restart, using proportionate tests rather than a new exhaustive edge-case suite.
