# AI Software Factory — v0.3.0 Implementation Task Plan

**Status:** Approved autonomous implementation plan for v0.3.0. Implementation authorized by owner. Implements the approved [Manifesto](Manifesto.md), [Architecture](Architecture.md), [Task Model](TaskModel.md), [Execution Model](ExecutionModel.md) and [Operator Experience](OperatorExperience.md). Those documents own the design decisions; this plan does not redefine them.

## 1. Development contract

Build the Factory itself autonomously with an external coding LLM and independent review agents, not with the Factory under development. Start from this clean repository; no legacy code migration, compatibility layer or branch-per-task workflow. Use the existing main development branch. Owner approval of this complete plan and an explicit start authorize all 15 tasks in scope. Do not begin implementation before that authorization. Thereafter select eligible work, implement, run proportionate verification, obtain an independent review, fix concrete findings, commit and push within authorized repository policy, and continue automatically. Task and phase boundaries are delivery/reporting points, not mandatory owner approval pauses.

The coordinating development session owns integration and reviewed Git delivery; independent reviewers must not review their own changes. Parallelize genuinely independent work where available, but serialize conflicting edits and shared Git operations. Do not add an orchestrator implementation, extra planning session or mandatory role per task merely to develop Factory. If independent review is unavailable, disclose it and do not claim task acceptance.

Escalate only a material design/scope/authority decision, a genuine missing prerequisite, or a technical blocker that persists after targeted investigation/correction. Ask a concrete question with evidence, options and recommendation. A blocked item does not stop unrelated work. Preserve accomplished work, report the actual blocker and continue with eligible tasks. Do not modify approved design documents to bypass a problem.

When a target-environment validation is unavailable (for example Docker, Claude Code authentication, VS Code, an authorized real project or external CI job), complete all feasible implementation and local verification and retain the exact missing evidence as BLOCKED/NOT RUN. A reviewed implementation with available checks passed may be committed as explicitly incomplete; do not report it as accepted or release-ready. Dependent implementation may proceed provisionally when the prerequisite's actual implementation and required interfaces are present and independently reviewed, and only its environmental verification remains blocked. Keep dependent acceptance pending until required prerequisite evidence is satisfied; a missing implementation or unresolved material design decision cannot be bypassed. Never substitute a simulated provider result for actual verification, or install unapproved infrastructure to satisfy a test.

Keep the design's TypeScript/Node.js, embedded SQLite, Claude Code, Docker workers and VS Code Extension choices. Linux, Windows 11 and macOS are targeted hosts with Linux worker containers; platform scope and verification are in the [Platform Support Plan](PlatformSupportPlan.md). Avoid unnecessary host-specific dependencies, and report actual verified platforms only. Pin supported tool/dependency versions against the actual development environment. Use official tooling and ordinary process/container supervision; no custom native helper, second database, message broker or generic provider platform.

Each task below is a deliverable for an external coding session. Scope identifies intended changes (not access permissions); dependencies describe genuine prerequisites. Agent assignments for Factory's own development are not Factory tasks. All five approved documents are inherited references. The owner supplies the prepared host/development environment and a suitable authorized project/repositories/services for real verification. Do not use DelishPlate-specific logic, implement its phases, provision infrastructure or perform technology PoC as part of Factory development.

## 2. Repository layout and shared boundaries

Use a small TypeScript repository with one engine runtime and CLI entry points, and a separate VS Code extension package. Proposed directories: `src/engine/`, `src/domain/`, `src/project/`, `src/agents/`, `src/mcp/`, `src/runtime/`, `src/delivery/`, `src/workflows/`, `src/cli/`, `src/contracts/`, `worker/`, `extensions/vscode/`, `tests/` and `docs/`. Keep them as modules, not independently deployed services. Tests follow their subject; no duplicate test harness per module.

Shared integration points (root package manifest/lock/config, engine composition and CLI command/interface registration, shared command contracts) may be updated by any task that genuinely needs integration. Sequence conflicting edits. Each task may adjust its own tests and minimal relevant implementation documentation; the five approved design documents are not writable implementation requirements. If a material deviation is necessary, stop and ask the owner rather than quietly changing the design.

Verification: build/typecheck affected packages, run focused tests for actual project-owned behavior and prove relevant real execution at integration boundaries. No mock coding-agent implementation, no external service-internal tests, no arbitrary coverage target, no repeated full regression for every task, no blanket clean/reinstall of dependency caches. Use deterministic fixtures for domain rules where useful; do not claim a fixture validates Claude Code, Docker or an external provider. Reuse valid evidence. Final release includes one proportionate integrated regression; repeat affected checks after a fix and justify a third identical full regression if two runs were clean. Reports record actual results and duration (PASS/FAIL/BLOCKED/NOT RUN), not inflated test counts. Retain the extension's real UI verification criteria where a suitable VS Code environment is available. If it is unavailable, continue extension implementation with independent logical review and feasible build/typecheck or command-contract checks; do not install unapproved tooling solely to run UI tests, fabricate UI test results, or stop unrelated development. Mark actual UI execution checks NOT RUN/BLOCKED and deliver reviewed source or a package if feasible, awaiting real operator verification.

## 3. Task summary

| Phase | Task | Delivery | Depends on |
|---|---|---|---|
| 1 — Foundation | T01 | Runnable host engine and CLI foundation | — |
| | T02 | Durable task/workflow domain | T01 |
| | T03 | Project configuration, templates and profiles | T01 |
| 2 — Execution engine | T04 | Scheduler, reservations and Task MCP | T02, T03 |
| | T05 | Real Claude Code host sessions and execution supervision | T04 |
| | T06 | Docker workers, assistance and recovery | T05 |
| | T07 | Source evidence, independent review and Git delivery | T06 |
| | T08 | Prepared services and external job continuation | T06 |
| 3 — CLI workflows | T09 | Task Plan end-to-end | T07 |
| | T10 | Work Request end-to-end | T07 |
| 4 — Operator experience | T11 | Extension shell, overview, plan and task editor | T09 |
| | T12 | Work Request conversation and decisions | T10, T11 |
| | T13 | Editable settings and agent profiles | T03, T11 |
| | T14 | Agents/logs and measured reports | T09, T10, T11 |
| 5 — Release | T15 | Packaged, installed and verified 0.3.0 | T08, T12, T13, T14 |

Phases group delivery, not extra verification jobs. T02/T03, T07/T08, T09/T10 and T12/T13/T14 have opportunity for independent work after prerequisites; coordinate shared integration files rather than forcing parallelism. After the owner approves this plan and explicitly starts it, all listed tasks are authorized within their stated scope. Dependencies determine admission, not repeated owner approvals. T08 is mandatory for final release, but ordinary plan/request workflow implementation does not wait on an unrelated external CI or credential validation; use T08 integration where relevant.

## 4. Phase 1 — Foundation

### T01 — Runnable host engine and CLI foundation
- **Description / scope:** Root package/build configuration, `src/engine/`, `src/cli/`, foundational storage and `src/contracts/`. Establish the Node.js runtime and one local data home with embedded SQLite, one-writer ownership and shared command boundary. Provide basic runtime start/status/stop and health response; keep command loop responsive. No worker orchestration yet.
- **Deliverables:** Buildable repository, engine/CLI entry points, data-home initialization, database foundation, runtime ownership and local structured command interface. Record necessary supported tool versions and development commands.
- **Acceptance:** Start the actual host engine, read structured status, stop and restart without losing persisted state; a second engine cannot take concurrent ownership of the same data home. Build and the relevant persistence/control checks pass.

### T02 — Durable task/workflow domain
- **Description / scope:** `src/domain/`, task/workflow storage and command contracts. Implement Task Model: plan/request, phases, task/subtask definitions, attempts, decisions, submissions/evidence, dependency validation, derived eligibility and lifecycle, approval/acceptance/amendment/cancel/reopen rules. Keep final acceptance dependent on all applicable checks and required delivery results. Runtime scheduling is T04.
- **Deliverables:** Engine-owned transactional records and domain commands usable through CLI; validated editable drafts and targeted amendments associated with approved scope. Record timestamps and relevant events for later reporting.
- **Acceptance:** Focused domain checks show valid lifecycle, blocked dependencies, distinct attempt versus task result, delivery-pending non-completion, targeted amendment/reopen, and task/phase/workflow acceptance where explicitly required. Verify records persist after runtime restart. No model sessions needed for deterministic rules.

### T03 — Project configuration, agent templates and profiles
- **Description / scope:** `src/project/`, profile configuration and built-in starter templates/skills in `src/agents/`, relevant engine/CLI configuration. One project with multiple project/reference repos, approved baselines, environment/service and credential references, policy/language, profile properties and capacity default 10. Profile editing includes the entire system prompt. Real credential consumption is T08.
- **Deliverables:** Editable project configuration, starter profiles for Planning, Coordinator, Development, DevOps, Code Review, Test/QA and Security Review, with owner-selectable/customizable instances and relevant starter skills. Support structured preview context and configuration validation; no generic plugin framework.
- **Acceptance:** Configure a prepared workspace, select/create/change profiles and model/prompt/skills/limits, disable a profile and observe actionable configuration status. Persist settings; do not mutate existing session configurations or bypass material-config change settlement rules. No secret values in stored definitions.

## 5. Phase 2 — Execution engine

### T04 — Scheduler, reservations and Task MCP
- **Description / scope:** Scheduler/coordination in `src/engine/`, `src/mcp/`, domain execution commands and shared contracts. Implement eligibility, capacity, intended write/resource coordination, attempt admission, semantic-event queue and direct assistance requests. MCP uses the same engine services. No READ locks or permission matrix; no agent polling for deterministic transitions.
- **Deliverables:** Local Task MCP endpoint and structured operations, deterministic scheduler with recorded attempts/reservations, actionable waiting reasons and semantic coordinator work. Per-attempt identity provides protocol integrity only.
- **Acceptance:** Focused scheduler checks demonstrate eligible independent work, overlapping write protection, blocked prerequisites, release/transfer for assistance and durable nonproductive coordinator issue handling. Verify actual local MCP calls reach the engine and record correct state. No fake coding agent.

### T05 — Real Claude Code host sessions and execution supervision
- **Description / scope:** `src/agents/` session runner, `src/runtime/` process supervision, relevant MCP integration. Construct sessions using exact configurable profile/model/prompt, relevant context/skills and separate protocol context. Run planning/coordinator on host; support appropriate investigation and authorized host-native execution as defined in Execution Model.
- **Deliverables:** Actual provider session start/stop, output/events, meaningful activity, attempt outcomes, deadline/retry handling, continuation record and supported session-resume behavior. Operator-readable diagnostics. Verify installed capabilities rather than assume provider features.
- **Acceptance:** Launch real Claude Code host sessions using configured profiles, perform an actual Task MCP interaction, observe their result and logs, continue a redirected read-only conversation, and settle ordinary interruption without treating process exit as task completion. No fixed short timeout or custom native process helper.

### T06 — Docker workers, assistance and recovery
- **Description / scope:** `worker/`, container/runtime supervision and scheduler integration. Prepared worker image and project-level mounts/network access, fresh container per attempt with reusable caches, primary/contributing agents, verification context, host worker capacity integration, controlled pause/resume/stop/restart. No host-resource provisioning or per-task sandbox.
- **Deliverables:** Real Docker worker execution, shared workspace/reference access, actual MCP connectivity, direct specialist assistance (including safe yielding/continuation with constrained capacity), managed process/container cleanup and recovery of unresolved effects.
- **Acceptance:** In an authorized prepared development workspace, run a real Claude Code container attempt that delivers a small real code change, obtain specialist assistance and continue the primary session without coordinator intervention. Observe concurrent compatible work and a representative interruption/restart without orphaned writers, lost source changes or duplicate active attempts. Respect default 10 worker capacity; no synthetic exhaustive interruption matrix.

### T07 — Source evidence, independent review and Git delivery
- **Description / scope:** `src/delivery/` evidence/Git services, verification integration and delivery-domain records. At relevant boundaries collect targeted observed changes without hashing ignored trees. Use independent code reviewer approval of exact candidate and commit message; engine serializes approved Git operations, task-level commit and default configurable push.
- **Deliverables:** Candidate/check records, review findings and direct correction routing, stale-evidence handling, explicit-path commits, per-repository delivery result/recovery, and required-delivery gate. Respect approved branch, remotes, production guard and partial changes.
- **Acceptance:** Use actual Factory-produced change and real independent reviewer, demonstrate correction when necessary and reviewed commit containing only intended changes in an authorized repo. Verify required delivery gates completion; a failed/uncertain delivery preserves existing evidence/commit and retries only the affected operation. Use a real local or authorized remote repo according to delivery policy; no automatic branch creation or destructive cleanup.

### T08 — Prepared services and external job continuation
- **Description / scope:** `src/project/` service/credential consumption, `src/delivery/` external operation supervision, runtime credential delivery and status records. Use configured host credential mechanism and ordinary provider tooling. Do not build a CI/CD platform or provision a service.
- **Deliverables:** Consumer-side environment configuration and credential reference resolution, targeted connectivity/authorized handshake and actionable missing prerequisites; external operation reference/status, bounded non-LLM observation, continuation after worker slot release/restart, and production authorization guard.
- **Acceptance:** Validate one approved real credential consumer and prepared service connectivity without exposing values or testing service internals. Observe an authorized real non-production external job through provided tooling, including recorded identifier and completion without an idle model session; demonstrate safe uncertain-operation handling with a focused domain check. If an actual external prerequisite is unavailable, report BLOCKED rather than substitute a mock result. Never execute production deployment for test purposes.

## 6. Phase 3 — Complete CLI workflows

### T09 — Task Plan Execution end-to-end
- **Description / scope:** `src/workflows/` plan workflow, related CLI and domain integration. Import proposed task plan to editable draft with source reference, use real Planning session to prepare relevant definitions, validate dependencies/profiles, allow owner edits, approve selected scope and start explicitly. Coordinator handles semantic issues only. Preserve required phase/final acceptance and affected-work amendments.
- **Deliverables:** Functional plan import/prepare/edit/approve/start/pause/resume and progress/decision/evidence commands using existing engine and reviewed delivery.
- **Acceptance:** With an owner-prepared project and authorized small real task plan, edit a draft, approve selected scope, start and reach actual reviewed delivery with build/application evidence. Show independent work continues when a separate task awaits an owner decision; no execution outside approval. No full-project rescan or repeat planning after ordinary correction.

### T10 — Work Request end-to-end
- **Description / scope:** `src/workflows/` Work Request conversation, CLI interaction, shared engine integration. Existing code investigation without mandatory project plan; retain evidence, owner direction/options/rejected alternatives, explicit authorized solution, simplest task(s), delivery and feedback. Enforce one active workflow and safe switch.
- **Deliverables:** Request creation/discussion/redirection, findings-only closure, scoped implementation authorization, direct authorized fix path, task execution and result display through existing domain services.
- **Acceptance:** Use real Claude Code on a prepared existing project: investigate a bounded real issue, redirect an option, confirm source stays unchanged before authorization, authorize one agreed correction, and verify its reviewed delivery. A findings-only request can close without tasks. Request queued during plan execution cannot bypass pause/settlement. No second scheduler or documentation handoff requirement.

## 7. Phase 4 — VS Code Operator Experience

### T11 — Extension shell, overview, plan and task editor
- **Description / scope:** `extensions/vscode/` extension package, shared CLI client and overview/plan/task-detail screens; minimal structured CLI changes where needed. Follow approved wireframes and single-project navigation. No client-owned lifecycle.
- **Deliverables:** Factory Activity Bar and overview, distinct runtime/workflow controls, actual progress/blockers, task/source import, editable 14-field task/subtask definitions (stable ID read-only), approval/start scope, evidence/delivery detail and safe amendments.
- **Acceptance:** Build and open the extension in VS Code against the real engine. Import/edit a task, change its assigned agent, approve/start a real authorized plan, see actual status/evidence and pause/resume. UI shows draft versus eligible READY, retains stale data explicitly on refresh failure, and does not claim completion while delivery is pending.

### T12 — Work Requests and decisions
- **Description / scope:** `extensions/vscode/` conversation and decision views, common task detail links and CLI integration. Implement the two-workflow interaction and applicable task/phase/workflow owner acceptance, not a second LLM engine.
- **Deliverables:** Request discussion, evidence/options, explicit solution authorization, redirection and findings-only closure, visible task/delivery result and feedback; actionable decisions and affected-work links.
- **Acceptance:** Use UI with actual Work Request workflow: redirect investigation, authorize an agreed solution and observe shared task delivery. Answer a genuine decision or required acceptance through UI, with persisted answer and no duplicate approval/unauthorized source change.

### T13 — Editable project settings and agent profiles
- **Description / scope:** `extensions/vscode/` settings/profile editor and existing configuration commands. Expose repository/baseline/environment/service references, delivery/language/capacity/deadline settings, template selection, all supported profile fields and full system prompt, skills and effective context preview.
- **Deliverables:** Save/cancel and validation, credential reference status without values, selectable profiles, reset to template, safe material configuration changes and subsequent-session application. No manual JSON/YAML editing required for ordinary settings.
- **Acceptance:** Through UI create/edit a profile, change model/prompt/skills, preview effective instructions and observe them on a subsequent real session. Edit capacity/settings and verify engine state; prevent unsafe active repository/environment changes until affected work settles and is revalidated.

### T14 — Agents, logs and measured reports
- **Description / scope:** `extensions/vscode/` agents/logs/reports views, engine/CLI reporting and diagnostics. Compute actual lifecycle interval measures, overlap, owner-only wait exclusion and per-attempt role/model. Include planning/coordinator time when no worker runs. Use selected actual workflow/scope comparison and export.
- **Deliverables:** Active/queued/recent attempt views, meaningful activity and actionable diagnostics, associated available logs, safe retry/interruption; task/subtask/phase/workflow elapsed and summed effort, wait categories, timeline and structured export.
- **Acceptance:** Compare UI report with underlying timestamps from actual executed workflows (including parallel/assistance intervals and owner waiting), show correct active slot count and distinct elapsed/summed time. Inspect real failed/stalled attempt information without a separate LLM diagnosis. Use focused arithmetic checks for interval overlap; do not fabricate estimates or compare incomparable scopes without labeling.

## 8. Phase 5 — Release

### T15 — Package and verify v0.3.0
- **Description / scope:** Root package/release configuration, `worker/`, `extensions/vscode/` packaging and separate operational setup/usage docs. Deliver runnable host CLI/engine, standard worker image/build instructions and a VSIX where packaging tools are available for the supported local environment. Verification is reported per actually verified platform. No legacy upgrade/migration or prepared project infrastructure installation.
- **Deliverables:** Version 0.3.0 release artifacts, concise installation/configuration/run guidance, engine/extension connection, actual verification summary with known limitations. Installation details remain separate from the design documents.
- **Acceptance:** Package and install the actual VSIX and engine in an available supported ordinary-user environment and verify connection. If VS Code execution is unavailable, preserve this verification as outstanding rather than blocking completion of the reviewed implementation; do not declare the full product verified. Use an owner-prepared authorized project to exercise the two approved primary journeys through VS Code: plan execution to reviewed delivery and Work Request investigation/redirection/authorization to delivery. Inspect task editing, agent profile configuration, decision/blocker, actual timing, and representative pause/recovery; reuse prior valid evidence and run one proportionate integrated regression. Report elapsed/agent/wait times and any genuine blocked prerequisites; release is not accepted based solely on simulated agents, screenshots or passing unit tests.

## 9. Autonomous delivery and reporting

At each task boundary record actual changed files, relevant acceptance/check results, elapsed time, independent review result, known limitations, repository commit and push result. Keep a concise current progress record (completed, in progress, blocked, provisional verification), with evidence linked to actual changes; no document revision diary or redundant report files. Review fixes target concrete findings; do not add speculative features, broad refactors or new design decisions as incidental improvements.

Provide concise milestone updates after T03 (foundation), T08 (execution engine), T10 (CLI workflows), T14 (operator experience) and T15 (release). These are informational; do not wait for owner review or a new start command. If an item is blocked, report actual milestone scope and outstanding verification rather than declaring the milestone complete. At the final boundary report implemented/accepted/blocked tasks separately, actual total elapsed time and agent/verification work where measurable, release artifacts and any remaining prerequisites. Only declare v0.3.0 release verified when every required acceptance criterion and real target-environment verification is satisfied. The final release is a single-project local Factory capable of both approved workflows, with usable operator controls and reports. Additional host-specific implementations beyond the initial supported environment, multi-project operation, generic providers, parallel human code editing, infrastructure provisioning and legacy migration remain out of scope.
