# AI Software Factory — Manifesto

## 1. Purpose

AI Software Factory turns an approved software project into working, verified software with minimal necessary human intervention. It coordinates development, verification, delivery and authorized deployment. Its purpose is software production, not project discovery, technology selection or infrastructure administration.

The initial engine target is 0.3.0. This is a new project, not an incremental revision of the previous Factory.

## 2. Design boundaries

- Local-first, designed for a single development machine with multiple concurrent workers. Do not design for distributed enterprise operation without a demonstrated requirement.
- Project- and technology-independent: a prepared project determines its own stack, repository layout, delivery process and phase numbering.
- Coordinator executes on the host; implementation workers execute in containers. Host-only work must be explicitly authorized and limited to its purpose.
- Use Task MCP for agent interaction with task state. The deterministic engine owns durable task state, dependency scheduling, resource reservations, execution lifecycle, admission, timeouts and recovery from interrupted execution.
- Agents interpret requirements, plan implementation, write code, verify results and propose technical resolutions. Do not spend model sessions deciding things the engine can determine directly.
- A VS Code extension provides a human operator interface. Use direct, understandable commands and status; an ordinary operator should not need another LLM to operate or diagnose the Factory.
- Start from a clean repository. No legacy database migration, backward compatibility or automatic transfer of old features, backlog or documentation. Reuse a proven technical component only when it meets the new design and materially reduces effort.

## 3. Project preparation and handoff

Project preparation is the responsibility of the project owner/architect, with optional LLM assistance outside Factory. It may be performed in any tool or session, independently of the Factory. The work depends on the specific project; the engine does not depend on that session or its artifacts beyond the approved handoff.

Required inputs, as applicable to the work being authorized:

| Input | Meaning |
|---|---|
| Requirements and approved UX/design | Product behavior, constraints, acceptance intent, designs/assets |
| Architecture | Selected technologies, module boundaries, integration and data contracts |
| Development standards | Project layout, code conventions, shared files, build/test rules |
| Services | Prepared runtime services, deployment destinations and credential references |
| Task plan | Outcomes, task boundaries, dependencies, acceptance criteria and material decisions |
| Repository | Prepared source baseline, accessible references/templates and project-specific build environment |
| PoC conclusions | Approved decisions, reusable code, model artifacts, fixtures and evidence where needed |
| Language settings | Documentation and communication languages |

These are logical source roles, not mandatory filenames. Existing documents may satisfy multiple roles. One authoritative source per decision; concise, modular documents and references to relevant sections. No duplicated rules or revision diaries.

Missing prerequisites block affected work with a concrete owner action. Independent authorized work may continue. External preparation is not a Factory execution: do not fabricate completion or acceptance records for it.

## 4. What the Factory does

| Responsibility | Scope |
|---|---|
| Planning | Translate approved requirements and plans into executable tasks with valid scopes, dependencies and acceptance evidence |
| Coordination | Assign roles/models, select DIRECT execution or justified subtasks, schedule parallel work, track progress |
| Implementation | Create and change application code, modules, configuration and application-owned database schemas/migrations |
| Integration | Implement adapters and consume pre-provisioned services, store accounts and third-party APIs using approved access |
| Build and verification | Restore dependencies, build/package applications and verify project-owned behavior and contracts |
| Review and correction | Evaluate current output against approved requirements, fix in-scope defects and retain truthful evidence |
| Delivery automation | Implement application Dockerfiles, CI/CD workflows, deployment manifests, packaging and release automation |
| Deployment | Execute approved deployment work using existing targets and tools, including authorized production releases |
| Source control | Follow project repository policy and ownership; commit and push only within approved authority |
| Documentation | Produce necessary project and implementation documentation, not redundant reports |
| Operator interaction | Expose decisions, blockers, progress, failures and actionable next steps in structured form |
| Execution reporting | Record real task/subtask/phase elapsed time, agent work, parallelism, queue time and owner waits |

## 5. What the Factory does not do

| Exclusion | Boundary |
|---|---|
| Product discovery and design | Does not invent product requirements, commercial rules or UX design intent |
| Fundamental architecture | Does not select or replace the project architecture without an owner decision |
| Technology discovery | No research comparing stacks, libraries, models or providers to choose the architecture |
| PoC and feasibility | Exploratory experiments, selection benchmarks and feasibility precede handoff; application acceptance tests remain in scope |
| Initial environment preparation | Does not install host toolchains, OS components, GPUs, drivers or pre-provisioned infrastructure |
| Infrastructure provisioning and operation | Does not create, reconfigure or repair external servers, clusters, brokers, databases, registries or storage services |
| Account and access provisioning | Does not create cloud/store/API/CI accounts, issue infrastructure credentials or obtain signing certificates/domains |
| Platform and library validation | Does not test internals of established libraries or external service engines merely because they are dependencies |
| Unrequested improvements | Does not expand approved scope, add unrelated refactoring or create work to satisfy task/test counts |
| Commercial/operational decisions | Does not decide licensing, purchases, production rollout or material changes to cost and risk |
| Replacement platforms | Does not build its own CI/CD platform, secret store or generic infrastructure management system |

The Factory can generate application-owned configuration and deployment artifacts for prepared systems. That does not authorize provisioning the underlying platform. Application feature tests are distinct from third-party internals tests. A code defect is distinct from an unavailable external prerequisite.

## 6. DevOps and delivery

DevOps is a development role: build, test, package, delivery and deployment automation for the application. Use the CI/CD provider selected by the project (for example GitHub Actions or Codemagic); integrate with its execution results rather than replace it.

- Continuous integration (restore, build, test, package) runs within approved project policy.
- Delivery to test/staging or a registry may run automatically under an approved project policy and environment access.
- Production deployment requires explicit authorization of the release and target. Once granted, the actions within that authorization may run automatically; no redundant per-command approval.
- Build/signing providers, registries, targets, accounts and credentials are supplied as project prerequisites.
- Distinguish external queue waits, failures and unavailable services. Do not repeatedly rebuild, poll or re-provision to hide a blocker.

## 7. Decision and credential boundaries

Agents make routine, in-scope implementation choices: method names, local organization, targeted test details, bug fixes and necessary execution decomposition.

The owner decides changes to product behavior, architecture, material dependencies, acceptance criteria, scope, permissions, external expenditure, risky/destructive operations and production release. Ask once with the concrete question, options and recommendation. Pending human requests and blockers must be visible; a comment cannot substitute for a decision or authorization.

Credentials are stored outside source control in the selected environment credential mechanism (for example Windows Credential Manager on the host). Services documentation declares only endpoint, environment, reference name and expected configuration key. Resolve the access needed for the authorized consumer; do not expose secret values to LLM prompts, task records, logs, reports or version control. Development/test must not consume production data or credentials inadvertently. Enforce necessary isolation and least access without adding unrelated security complexity.

## 8. Language

| Setting | Default | Scope |
|---|---|---|
| Documentation language | English | Project documentation, task/subtask definitions, acceptance criteria, technical reports and commit messages |
| Communication language | English | Owner-facing planning conversation, progress, decisions, blockers, task comments and acceptance summaries |
| Code language | English | Source identifiers and code comments; preserve required external names |
| Engine internal language | English | State/error codes, MCP tool names, configuration keys and agent system instructions |
| UI language | VS Code locale | Operator interface; independent of project documentation and communication language |

Documentation and communication language are independently configurable per project. Preserve source facts, literal code, external identifiers and stable tool/state values. Do not translate machine-readable codes. Where documentation and owner-facing conversation serve different audiences, use their respective settings; no separate translation agent or mandatory translation pipeline is needed.

## 9. Execution and quality principles

- Prefer one meaningful outcome per task and direct implementation when a single role can complete it. Decompose only for genuinely distinct responsibilities, execution contexts or safe parallelism.
- Plan necessary shared file paths and real prerequisites. Do not create dependencies merely to serialize work.
- Schedule eligible independent work when capacity permits. The engine maintains state and surfaces waiting reasons; the coordinator reacts to material events instead of running continuously without work.
- Keep work proportionate: common CRUD and UI/API changes need focused tests, not enterprise-scale validation. Verify what the application owns. For external environment readiness, use bounded connectivity and an authorized handshake where required.
- Preserve approved acceptance criteria and necessary quality/security gates. A worker self-check is not a required independent review; verify the actual task output when necessary rather than review every implementation subtask by default.
- Reuse current valid evidence. Run targeted regressions after changes; a third identical full regression after two clean runs requires a concrete justification.
- Report honest results: not run, failed, blocked and passed are distinct. Missing evidence is not success. Stop unproductive loops and surface the actual blocker rather than repeat planning, verification or launch attempts.
- Maintain explicit chronological records of important execution and decision events, while keeping working documents and agent context concise.

## 10. Success

The product succeeds by delivering correct working software with low operator burden and reasonable end-to-end elapsed time.

Measure actual acceptance outcomes, productive agent time, coordinator/planning overhead, time spent blocked or waiting for a human, utilization and effective parallelism. Task counts, model sessions, test counts, review counts and document length are not success metrics.

The first practical validation target is an already-prepared project progressing through real implementation work with a usable VS Code operator workflow. DelishPlate is a candidate: its repository/environment preparation and AI PoC phases are performed independently, and the Factory consumes their approved outputs. Do not encode any DelishPlate-specific phases or technologies into the engine.

Architecture and implementation decisions are defined after this manifesto is approved. A proposed feature must serve this purpose and justify its complexity; otherwise omit it.
