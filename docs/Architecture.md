# AI Software Factory — Architecture

**Status:** Approved architecture baseline for v0.3. Implementation details belong to the Task Model, Execution Model and Operator Experience documents; changes to approved architectural decisions require an explicit owner decision.

Source of authority: [Manifesto](Manifesto.md).

## 1. System boundary

One Factory instance runs one prepared project on one development machine. Its data home, engine process, worker capacity and project workspace are dedicated to that project. A project may contain multiple source repositories and read-only reference repositories. No project registry, multi-project scheduler or distributed service is required.

Factory is a development authority, not the owner of the project's infrastructure. The owner supplies the workspace, sources, toolchains, external services and credential references. Humans and external coding agents do not concurrently edit project source while Factory is active.

## 2. Component overview

```mermaid
flowchart TB
    O[Project owner / operator] --> UI[VS Code extension]
    UI --> CLI[Factory CLI]
    O --> CLI
    CLI --> E[Engine — host process]
    E --> DB[(Local SQLite store)]
    E --> P[Planning agent — host]
    E --> C[Coordinator — host]
    E --> W[Implementation / verification workers — containers]
    E --> H[Authorized host execution]
    P --> MCP[Task MCP]
    C --> MCP
    W --> MCP
    MCP --> E
    W --> WS[Project repositories / read-only references]
    H --> WS
    W --> S[Prepared external services]
    H --> S
```

All task commands pass through the engine's application/domain services. CLI and MCP are two interfaces to the same authority, not independent task engines. The extension is an operator client; it never writes the task database directly.

| Component | Responsibility |
|---|---|
| Engine core | Task and plan rules, transactions, execution authorization, decisions, evidence, scheduling and resource reservations |
| Runtime | Starts/stops agent processes and containers, tracks liveness, deadlines and exit outcomes |
| Task MCP | Named task actions and role-appropriate task context for agent sessions |
| Claude Code runner | Constructs configured agent sessions using the declared role, model, relevant skills and authorized tools/context; collects outcomes |
| Workspace and credentials | Maps shared repository paths, records intended write scopes, resolves authorized credential inputs |
| Operator interface | CLI and VS Code UI for task plan execution, Work Request conversation, control, observations, decisions and reports |

These are internal responsibilities of a modular engine, not six separately deployed services. Prefer simple modules and explicit interfaces over a generic plugin framework.

## 3. Technology stack

| Area | Choice |
|---|---|
| Engine, runtime, MCP, CLI | TypeScript / Node.js, one host runtime process |
| Persistence | Embedded SQLite, single engine-owned database per instance |
| Agent provider | Claude Code, with model selection per configured agent profile |
| Worker runtime | Linux containers on Docker; shared project source access and read-only reference repositories |
| Operator interface | TypeScript VS Code extension, structured CLI responses |
| Host platforms | Local host with supported Node.js, Claude Code and Docker. Linux, Windows 11 and macOS are targeted hosts; worker containers are Linux containers. Prefer actual capability checks to static operating-system restrictions and keep OS-specific behavior in the modules that need it. Do not claim compatibility for a platform without real-environment verification; verified platforms are recorded in the implementation status. |

TypeScript/Node.js and SQLite are the selected foundation because the previous Factory has already exercised these tools, and the VS Code client uses TypeScript. This is a clean architecture, not a requirement to copy the old package tree, native helper or dependencies. In particular, no native addon, separate database server, generic provider adapter or custom message broker is assumed.

The engine's implementation language is distinct from the language of a project it develops. For example, DelishPlate may target .NET 11 without requiring the engine to use .NET. Exact dependency versions, process controls and transport implementation are selected in the execution design against the supported host.

## 4. Single authoritative state store

A local data home outside the project repositories contains configuration, the SQLite database, bounded execution logs and evidence references. One active engine owns state mutations for an instance; CLI, extension and agents use engine commands. Keep persistent facts in a single store rather than independent control/project stores requiring reconciliation.

Persist only information required for operation and traceability: approved input/plan references, relevant planning/Work Request conversation context and findings, tasks and dependencies, acceptance conditions, decisions, execution attempts, active reservations, evidence and relevant lifecycle events. Keep project context available across interaction turns; do not reread the full documentation on every response. Apply task/execution transitions atomically with their related records. No external database server, separate event-stream platform or event-sourced reconstruction framework.

Task state and execution attempt state are distinct. A successful agent process does not automatically mean a task is complete. An accepted task is not automatically invalid merely because a later agent attempt ends. The Task Model must specify which results and evidence authorize each transition.

## 5. Project workspace and source control

Choose a shared local project workspace for the first version. This is viable because the Factory is the only active implementation authority, and it avoids branch-per-task worktrees, automatic merge orchestration and artificial task checkouts.

- Each configured repository has a stable identity and location; references are read-only and pinned to an approved baseline. A task specifies its intended repository-relative write paths and shared resources; agents can read the entire project workspace.
- All agents can access the project repositories for reading and use the tools, resources and prepared services available in the configured project environment. Do not implement per-task or per-agent resource/service allowlists, access grants or approval steps for ordinary use. Implementation agents work in the same writable project workspace without per-task path mounts, file ACLs or native scope-enforcement helpers. Role/task instructions define intended changes; planning, investigation and review do not modify implementation. Use simple read-only access for read-only execution contexts where applicable. References remain read-only; engine state, unrelated host files and credentials are not exposed as writable project resources. This is a trusted development environment, not a per-task security sandbox.
- The scheduler admits independent work when intended write scopes and shared resources are compatible. All agents may inspect project source; read access does not acquire a broad workspace lock. Shared solution/package/contract files have real ownership and sequencing. Logical reservations coordinate work; they are not access-control boundaries. Finished attempts do not retain reservations indefinitely while awaiting unrelated acceptance.
- Build and test outputs, caches and tool environments are kept out of source evidence and do not create routine reservation/checkpoint pressure. Never recursively hash an entire repository or ignored dependency tree on the engine loop.
- Record the relevant source baseline, observed changes and submitted evidence using lightweight source-control information and targeted checks. Code Reviewer checks actual relevant edits against intended scope: a file that a task changed outside its planned write paths is part of its submitted change, marked for the reviewer, who approves it with a reason or returns the result. Edits that cannot be assigned to one task prevent acceptance of affected work until corrected or resolved; Security Reviewer handles security-relevant deviations. Do not rerun unrelated reviews or automatically revert changes. A shared workspace permits observation of unexpected changes but cannot always prove which concurrent agent made them; report ambiguity honestly and resolve only affected work. Verify the intended submission, not a moving target; if relevant output changes, re-evaluate its affected evidence.
- Keep project Git operations within the approved repository policy. Separate work by scope, not mandatory task branches. No automatic history rewrite, broad cleanup or overwrite of reference code. Multiple repositories are handled explicitly; no artificial distributed commit transaction.

When a task fails with partial edits, preserve the affected work and prevent conflicting dependent execution until it is corrected or resolved through the existing owner decision. Do not silently discard source changes or block unrelated work. Detailed conflict, correction and commit rules belong in the Task/Execution Models.

## 6. Operator workflows, execution and acceptance

The Factory has two operator workflows sharing one project, one task model, one scheduler and one execution/verification system. The operator selects the intended workflow; an investigation message must never be interpreted as permission to implement.

### Task Plan Execution

For new project development or a planned enhancement, the owner supplies the relevant project documentation and proposed task plan. The plan need not be executable or already approved at intake; approval of the prepared execution scope is required before implementation begins. Planning reads relevant source context, raises missing decisions and produces the simplest valid executable structure, including scopes, real blocking dependencies and acceptance conditions. The owner approves the intended work and execution authority, and starts execution explicitly. Planning does not modify source or launch implementation work. Factory executes approved tasks autonomously and reports progress.

### Work Request

A Work Request starts with an accessible existing project repository and a natural-language request. A formal task plan, full requirements, architecture or development-standards document is not required. Existing relevant documentation is optional context; inspect code and configuration when it is absent. Require only the access and decisions necessary for the requested work, and never generate a documentation package as a precondition.

1. Establish relevant current project context and provide a short status summary when useful. Accept the natural-language problem statement or a specific authorized work request.
2. Investigate existing application behavior using read-only source access and approved non-destructive diagnostics. Analysis agents may collect targeted evidence without source-write or deployment authority. Do not treat diagnosis as a change request or provision missing tooling/services.
3. Present observed facts, hypotheses, alternatives, recommendation and material risks. Preserve enough conversation and evidence to continue the discussion when the owner corrects an assumption or redirects investigation. Do not start an implementation merely because an agent proposes a fix.
4. On explicit owner approval of the solution and its implementation scope, translate the agreed correction into one direct task or the few necessary tasks and execute using the shared engine. Keep the approved solution, expected outcome, bounds and relevant rejected alternatives with the Work Request and its related tasks. Approval authorizes only that request and agreed approach; do not implement rejected alternatives or use it as permission for other work. Do not write or publish a separate formal task plan or ask for a second implementation authorization covering the same agreed scope. A clearly specified and authorized routine fix can omit exploratory analysis. An unresolved investigation or findings-only request can end without implementation.
5. Verify the relevant change and report results to the owner. Further feedback can continue the Work Request conversation.

A Work Request is not a second engine, a mandatory phase tree or a separate investigation product. Use the existing Claude Code runner and engine-owned conversation context to support planning, read-only investigation and operator interaction; grant only the appropriate capabilities. Investigation attempts may be recorded for traceability and timing, but must not imply accepted implementation or manufacture implementation tasks. A scope change requires approval only for affected work. Interaction details belong to the Operator Experience and Execution Model.

The engine's scheduling loop is deterministic:

1. Determine eligible work from approved scope, settled prerequisites, resources and instance capacity.
2. Launch the eligible work using its assigned, enabled agent profile and that profile's configured model; record its attempt and active reservations.
3. Observe results, relevant evidence and execution outcome; free or retain protection only as required by the actual remaining work.
4. Verify the submitted task output according to the approved verification policy. Accept automatically when required criteria, checks and applicable delivery operations are satisfied and any explicitly required owner acceptance has been recorded, as defined in the Task Model and Execution Model.
5. Make eligible downstream work available; if a task fails, target the defect or report an actionable blocker.

Coordinator sessions deal with semantic decisions: meaningful decomposition, unresolved implementation issues, review interpretation and necessary owner questions. Ordinary scheduling, task-state transitions, capacity calculations, timeouts, lock release and displaying blockers neither require coordinator participation nor wait for its approval. Do not wake a coordinator simply because time has elapsed. Automatic retry is bounded and tied to a reason; failures requiring a decision produce a structured owner request rather than an unproductive loop.

## 7. Agent roles and skills

Both Task Plan Execution and Work Request use the same project-local agent profiles. Factory ships a small collection of built-in role templates, including starter instructions and relevant default skills. At project setup, the owner selects templates and customizes copies for the project. The operator interface exposes the profiles for selection and editing; accepting defaults requires no separate handoff agent document. Only roles useful to the project or current work need to be enabled.

| Role | Primary responsibility |
|---|---|
| Planning | Read approved inputs, ask material questions and translate the agreed plan or solution into tasks |
| Coordinator | Resolve semantic execution issues, choose appropriate enabled agent profiles when judgment is needed, propose decomposition and communicate findings/decisions; engine owns scheduling and launch |
| Development | Implement and correct project code; use configured Backend, Frontend, Mobile or AI profiles when relevant |
| DevOps | Application build/test/delivery automation and authorized deployment against prepared infrastructure |
| Code review | Independently inspect submitted Factory code for correctness, scope and architecture compliance |
| Test / QA | Verify relevant approved application behavior and acceptance evidence; no arbitrary additional criteria |
| Security review | Evaluate material application security risks when the project policy or task requires it |

A host executor is an authorized execution context, not a reason to create a separate subtask for every command. A suitably skilled role can perform read-only Work Request investigation without becoming a new mandatory investigation role. Agent sessions load only relevant role instructions, assigned skills and current task context.

An agent template defines the role type and initial profile properties. A project copy contains an editable name, description, responsibilities, full editable system prompt, model, selected skills, tool preferences, execution context and limits. The owner can create additional profiles from a template, change every supported profile property and enable/disable profiles as needed. Engine-enforced command, credential and execution authority rules are not editable prompt text; task write scope is a work and review contract, not a filesystem restriction. Preserve built-in templates; changes to the project copy apply to subsequent launches, not an already running agent session.

The Agent Profile editor exposes the full Factory-provided role system prompt, not only an additional-instructions field. This applies to every agent template, including Planning, Coordinator, Code Reviewer, Security Reviewer and Test/QA. The owner may replace or reset the prompt to the built-in template, without an engine release. Preview the effective Factory-supplied prompt/context with the relevant profile and selected skills; dynamic task context can be previewed for a chosen task. Preserve the exact configuration used for an execution as a record; no dedicated prompt version-management platform is required.

Construct the session from the editable profile system prompt, relevant configured skills, applicable project/task context and a separate minimal engine-generated protocol context (task/session identity, allowed MCP operations, runtime state). Engine command and authorization rules are enforced independently of the prompt. No hidden duplicate Factory role instructions that defeat owner edits; provider-internal instructions are outside Factory control. Preview does not expose credential values. Changes apply to subsequent launches, not live agent sessions.

A skill describes reusable knowledge, a procedure, a project pattern or a reference example; it does not grant additional authority. Provide built-in starter skills; the owner may select, add or replace project skill references, including approved skill documents in reference repositories. Project-provided requirements may guide profile selection but need not duplicate the profile configuration in handoff. No automatically discovered executable plugins.

A Work Request uses the same preselected profiles and requires no new agent catalog document. For either workflow, planning or coordination selects an appropriate enabled profile when semantic judgment is needed; an active agent can also request an enabled specialist profile directly for ordinary in-scope assistance under the same task, as defined in the Task Model. Such requests do not require a coordinator session or a new role. The engine validates that assignment and launches the configured model and allowed relevant skills; no model substitution is implied by scheduling. If a necessary capability is missing, ask the owner to configure it rather than silently create a new profile. Do not require every development or verification specialty for each task, and do not load unrelated instructions. The engine still controls execution role boundaries, host execution, credential delivery and required verification; ordinary access to project tools, resources and prepared services is not restricted by task or agent. Scope compliance is checked through code review and targeted Security Reviewer intervention rather than per-task permissions. Exact configuration fields and role assignment rules belong to the Execution Model.

## 8. Execution environments and external services

| Execution context | Work |
|---|---|
| Planning on host | Read approved source context, prepare plan; no implementation access |
| Work Request investigation | Read permitted source and run authorized non-destructive diagnostics in an appropriate execution context; no project-source changes or deployment |
| Coordinator on host | Read task state and make authorized orchestration decisions; no source implementation |
| Container worker | Code, project-owned configuration, local builds/tests and integration verification |
| Verification worker | Review/test the subject output with required read access and isolated report/test outputs; no changes to implementation |
| Authorized host execution | Native builds, device/GPU-dependent operations, application image builds or external deployment commands that genuinely require host access |

Host execution must be expressly in the assigned task authority, operate as the ordinary local user and receive only the access necessary for its purpose. Host commands are not claimed to be sandboxed merely because launched by the engine. Protect the host from unrestricted ordinary container workers, privileged mounts and unrestricted infrastructure access. A CLI provider session must not automatically inherit tools, credentials or hooks unrelated to the configured project environment. The Execution Model defines ordinary process/container boundaries, project access and cleanup behavior, not a new per-task sandbox.

Project services documentation or equivalent Factory configuration supplies relevant environment, endpoint, credential reference and expected configuration key, with consumer information where useful. Service definitions are project-level, not task or agent permissions. Work Requests use available service configuration directly and do not require a separate Services.md document. Resolve credentials through the selected host credential mechanism for the consuming application/tool in the configured project environment, without a task- or agent-specific grant; no values in model context, task data, evidence or repository files. A missing tool or credential blocks affected work, not independent work. External service readiness is limited to consumer connectivity and necessary authorized handshake. Factory does not provision or start underlying infrastructure.

For CI/CD use the project's approved external provider and existing deployment targets. Treat queued external operations separately from active worker effort. Do not have a worker or coordinator continuously poll just to await a remote build. The runtime observes external completion by an appropriate bounded mechanism, holds only necessary resources and surfaces an actual timeout or failure. Production authorization is specific to approved release and target.

## 9. Runtime and operator behavior

The host engine remains responsive independently of agent or infrastructure operations. Blocking filesystem scans, container waits and remote calls must not occupy its command/heartbeat loop. Agent execution, verification, remote jobs and host processes are supervised independently.

All waiting work is classifiable: prerequisite, reservation/capacity, external operation, required decision or actionable failure. The engine can expose its active attempts and their reasons without invoking another LLM. When nothing is running and work remains, a meaningful status or blocker must exist; never silently spin.

Pause stops new admissions and settles or stops existing work according to the explicit operation. Stop/restart reconcile only actual in-flight executions and reservations; completed work remains completed. Do not leave orphaned process/container work capable of modifying the source after a cancelled attempt. Preserve partial edits and evidence; do not promise rollback of external side effects. Restart cannot be treated as proof of completion.

The CLI provides structured project, plan, task, execution, decision and reporting commands. The extension presents the same data as actionable status, not a second state machine. Provide distinct entry points for task plan execution and Work Request discussion. Operator operations include approve/start, pause/resume/stop, submit and redirect an investigation, explicitly authorize a Work Request solution, answer decisions, inspect evidence and review time reports. UI designs and precise command contracts belong in the Operator Experience document.

## 10. Evidence and performance

Quality checks are driven by the approved acceptance policy and actual task scope. Verify application code and relevant integration contracts, not third-party internals. Reuse exact current evidence. Independently verify the intended task outcome where required; do not automatically turn every subtask into another round of reviews and tests.

Track elapsed task, subtask and phase time independently of attempt duration. Record planning/coordinator/Work Request investigation activity, worker summed and overlapping time, queue/reservation waits, external waiting, decisions and failures. Wall-clock elapsed is measured from actual lifecycle boundaries; parallel intervals are not additive. Owner waiting must be separate from Factory active time. Report actual pass/fail/blocked/not-run results.

Validate real planned implementation in a prepared workspace and a representative Work Request conversation from diagnosis and owner direction to an authorized correction using the VS Code experience. DelishPlate is a candidate, not an engine-specific schema. Validate useful development progress, correct output and a small number of representative interruption/failure scenarios rather than hundreds of synthetic edge cases.

## 11. Next design documents

| Document | Decision boundary |
|---|---|
| TaskModel.md | Task/phase/subtask identity, state transitions, dependencies, completion, decisions and acceptance rules |
| ExecutionModel.md | Startup/session/worker supervision, concrete access enforcement, reservation semantics, source evidence and recovery |
| OperatorExperience.md | Wireframes, commands, status, decisions and reports |
| TaskPlan.md | Small, ordered development deliverables and proportionate verification |

Installation, packaging and upgrade instructions are separate operational documentation. No legacy migration, generic plugin system, managed services platform, multi-project UI or multi-provider abstraction is planned.

The approved manifesto and architecture govern the next design documents. Define the detailed task contracts and execution behavior before deriving implementation tasks.
