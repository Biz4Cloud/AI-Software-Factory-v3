# AI Software Factory — Manifesto

**Status:** Approved product baseline for v0.3. Scope changes require an explicit owner decision.

## 1. Purpose

AI Software Factory turns an approved software project into working, verified software with minimal necessary human intervention. It coordinates development, verification, delivery and authorized deployment. Its purpose is software production, not project discovery, technology selection or infrastructure administration.

The initial engine target is 0.3.0. Start from a clean design and repository; there is no legacy migration or backward-compatibility requirement. Reuse proven technical components only where they meet the product's actual needs. Do not build features for hypothetical future use.

## 2. Design boundaries

- Local-first, single development machine, multiple concurrent workers. Each Factory instance is dedicated to exactly one project; no multi-project registry, scheduling, selection or shared worker pool. Different projects may use separate independent instances.
- Project- and technology-independent: a prepared project defines its own stack, repository layout, delivery process and phase numbering.
- Coordinator executes on the host; implementation workers execute in containers. Host-only work is explicitly authorized and limited to its purpose.
- Use Task MCP for agent interaction with task state. The deterministic engine owns durable task state, dependency scheduling, logical work reservations, execution lifecycle, admission, timeouts and interrupted execution handling.
- Agents interpret requirements, plan implementation, write code, verify results and propose technical resolutions. Do not spend model sessions on decisions the engine can determine directly.
- Claude Code is the initial coding agent. Models are configured on project agent profiles, including planning, coordination, implementation and review profiles. Support for multiple coding-agent providers or a generic orchestration platform is not a requirement.
- A VS Code extension provides a human operator interface. An operator should not need another LLM to operate or diagnose the Factory.

## 3. Project and repository model

A project is one logical workspace containing its configured repositories, references and project settings, not necessarily one Git repository. A Task Plan is an input to Task Plan Execution, not part of the definition of a project; Work Requests do not require one. Monorepo and multi-repository layouts are both valid; Factory does not prescribe or transform the repository topology.

| Repository type | Purpose | Access |
|---|---|---|
| Project | Application source and deliverables under active development | Project-wide read access for agents; implementation agents can write project source, subject to task scope policy and review |
| Reference | Approved templates, example implementations and reusable components | Read-only |

Project repositories and reference repositories are provided by the owner, with their locations and approved source baselines. A task identifies its intended write paths and shared resources; dependencies can cross repositories. These are coordination and review boundaries, not access-control lists. All agents may use the resources, tools and prepared services available to the project's configured execution environment, without task- or agent-specific resource/service allowlists or access grants. Implementation agents have access to the shared project source without per-task filesystem restrictions. Planning, investigation and verification must not modify implementation. Shared contracts and files require explicit ownership and coordination. Source control follows the approved policy of each repository.

Use reference code and templates as approved inputs; do not modify the source reference, replace it without permission or automatically synchronize new versions. Adapt code integrated into the project only within the assigned scope. No application/reference-template catalog, generator or synchronization platform is required. This does not exclude the small built-in agent-template catalog used for configuring agents.

## 4. Project preparation and handoff

Preparation is the responsibility of the project owner/architect, optionally using LLM assistance outside the Factory. The engine is independent of that session or tool and consumes only approved preparation outputs.

**Task Plan Execution** requires an approved task plan and the project documentation needed to implement it. The owner supplies the following inputs where applicable to that plan:

| Input | Meaning |
|---|---|
| Requirements and approved UX/design | Product behavior, constraints, acceptance intent, designs/assets |
| Architecture | Selected technologies, module boundaries, integration and data contracts |
| Development standards | Code conventions, repository layout, shared files, build/test rules |
| Services | Prepared services, deployment destinations and credential references |
| Task plan | Planned outcomes, scopes, dependencies and acceptance intent |
| Repositories and environment | Prepared source baselines, reference locations and ready development tools |
| PoC conclusions | Approved decisions, reusable code, model artifacts, fixtures and evidence where needed |
| Language settings | Documentation and communication languages |
| Agent configuration | Any project-specific expectations or skill references; select and configure agent profiles in Factory, not a mandatory handoff document |

These are logical source roles, not mandatory filenames. Existing documents may satisfy multiple roles. Use one authoritative source per decision, concise modular documents and relevant references, not duplicated instructions or revision diaries. These documentation requirements apply to Task Plan Execution; they are not a prerequisite checklist for every Work Request.

Factory works on prepared new or existing projects through two distinct operator workflows, using the same task execution engine:

| Workflow | Purpose | Authority |
|---|---|---|
| Task Plan Execution | New project development and planned enhancements | Owner-approved plan and execution scope; autonomous implementation and acceptance within that scope |
| Work Request | A bounded request concerning an existing application, such as investigation, review of behavior or correction | Natural-language request; investigation and owner-directed solution when needed, explicit implementation authority before writes |

A Work Request requires only an accessible project repository, the owner's natural-language request and any access or inputs essential to that request. There is no mandatory task plan, requirements document, architecture document, development standards document or formal handoff package. If documentation exists, read relevant sections as context; otherwise inspect the current code and applicable project configuration. Ask only for material missing decisions or access. Do not create missing project documents simply to run a Work Request.

Read-only work starts from the current project context and the owner's natural-language request. Read-only investigation of existing software, including non-destructive diagnostics within approved access, is in scope. Findings distinguish observed evidence, hypotheses and solution options. The owner can redirect further investigation before any source change. A known, explicitly authorized correction may proceed directly to implementation; a problem description or request to investigate is not implementation authorization. An investigation may end with findings alone.

Once the owner approves a solution and explicitly authorizes its implementation, translate only the affected work into the simplest executable task or tasks. Retain the approved solution, scope, constraints and relevant rejected alternatives with that Work Request; approval of one request does not authorize another request or any rejected alternative. Do not require a full project plan, a separate Work Request scheduler or an artificial implementation task for a discussion. The request and relevant agreed decisions provide the work scope and acceptance intent; no separate planning document is required. Both workflows share applicable existing project standards, execution, review, acceptance, records and reporting.

Both workflows use the same agent profiles configured in the Factory for the project. The Factory provides built-in agent templates and starter skills. At project setup the owner selects and copies the relevant templates, accepts the default profiles or creates customized profiles from them. The owner can edit profile names, descriptions, the full agent system prompt and responsibilities, model, assigned skills, tool preferences, execution context and limits within the engine's supported authority. The selected agent profiles are project configuration, not a mandatory handoff document. Project-specific expectations and skill references may be supplied alongside the handoff. A Work Request can use the configured default profiles without any formal handoff package.

The operator can inspect, replace and reset every project agent profile's full system prompt to its template default, including Planning, Coordinator and review profiles. Preview the effective Factory-supplied instructions and context before a launch; keep engine-generated task identity, runtime state and required MCP protocol context separate from editable role instructions. Apply changes to subsequent sessions without rebuilding or releasing the engine.

A role defines what the agent does; a skill supplies relevant working knowledge or a procedure. Project-provided skills are explicit, accessible references, assigned only to roles or work that need them. Do not automatically invent roles, load every skill for every session, or use role or skill text to grant tools, credentials or write scope. Built-in templates remain a starting point; project-local edits must not modify the base templates or bypass engine-enforced role boundaries. Agent and skill configuration is separate from execution authority. Project-wide source access does not authorize unrelated edits.

External preparation is not Factory execution: do not fabricate task completion or acceptance records for it. Missing prerequisites block affected work with a clear owner action; independent authorized work may continue.

## 5. What the Factory does

| Responsibility | Scope |
|---|---|
| Planning | Translate approved task plans and authorized Work Request solutions into executable tasks with valid scopes, dependencies and acceptance evidence |
| Work Request investigation | Examine existing application problems, present evidence and alternatives, and continue the directed discussion without unapproved source changes |
| Coordination | Resolve semantic execution issues, choose appropriate enabled agent profiles when agent judgment is needed, and propose DIRECT execution or justified subtasks |
| Scheduling | The deterministic engine evaluates prerequisites, reservations and capacity, launches configured profiles and tracks execution lifecycle |
| Implementation | Create and change application code, modules, configuration and application-owned database schemas/migrations |
| Integration | Implement adapters and consume prepared services, store accounts and third-party APIs using approved access |
| Build and verification | Restore dependencies, build/package applications and verify project-owned behavior and contracts |
| Review and correction | Review Factory-produced output against approved requirements and task scope; correct defects and unexpected changes |
| Delivery automation | Implement application Dockerfiles, CI/CD workflows, deployment manifests, packaging and release automation |
| Deployment | Execute approved deployment work using existing targets and tools, including authorized production releases |
| Source control | Follow repository policy; commit and push within approved authority |
| Documentation | Produce necessary project implementation documentation and evidence |
| Operator interaction | Expose progress, decisions, blockers, failures and actionable next steps |
| Execution reporting | Record actual task/subtask/phase elapsed time, agent work, parallelism, queue time and owner waits |

## 6. What the Factory does not do

| Exclusion | Boundary |
|---|---|
| Product discovery and design | Does not invent product requirements, commercial rules or UX design intent |
| Fundamental architecture | Does not select or replace project architecture without an owner decision |
| Technology discovery and PoC | Technology selection research, exploratory PoC and feasibility precede handoff; existing application investigation, implementation and acceptance tests remain in scope |
| Project environment preparation | Does not install host toolchains, OS components, GPUs, drivers or underlying infrastructure |
| Infrastructure provisioning and operation | Does not create, reconfigure or repair external servers, clusters, brokers, databases, registries or storage services |
| Account and access provisioning | Does not create cloud/store/API/CI accounts, issue infrastructure credentials or obtain signing certificates/domains |
| Platform and library validation | Does not test internals of established libraries or external services merely because they are dependencies |
| Parallel human development | No concurrent human/external-LLM source editing, manual-work reservations, automatic reconciliation or dedicated review of externally developed changes |
| Unrequested improvements | Does not expand scope, add unrelated refactoring or create work to satisfy task/test counts |
| Commercial/operational decisions | Does not decide licensing, purchases, production rollout or material changes to cost and risk |
| Replacement platforms | Does not build its own CI/CD platform, secret store or generic infrastructure management system |

Factory generates application-owned configuration and deployment artifacts for prepared systems; that is not authorization to provision the underlying platform. A defect in application code is distinct from an unavailable external prerequisite.

## 7. Human role, decisions and acceptance

The human is the project owner/operator, not a parallel developer. The Factory is the sole implementation authority during its active work.

- The owner provides prepared inputs, defines requirements, approves relevant scope and makes material decisions. The owner can inspect code, use the application, report defects, provide feedback, request changes and pause or resume work.
- The owner and external LLMs do not edit project source or disrupt active environments while Factory is developing. If external development is necessary, stop Factory and treat the changed source as a separate preparation input requiring an explicitly approved baseline before work resumes. Automatic reconciliation is out of scope.
- The Factory handles ordinary in-scope implementation choices and defect correction. Owner decisions are required for material changes outside the already approved product behavior, architecture, dependencies, acceptance criteria, scope and permissions, and for unauthorized external expenditure, risky/destructive operations and production release. Do not ask again about an already approved decision.
- Planning, Work Request investigation and implementation are distinct. Approve the intended implementation and authority before execution. A scope change requires approval of the affected work; do not require repeated authorization of unchanged work.
- Normal task and subtask decisions and acceptances are automatic when their approved criteria and required checks are met. Human acceptance is required only where the project policy or the approved task calls for it.
- Ask once with a concrete question, options and recommendation. Pending decisions and blockers must be visible; a comment cannot substitute for a required decision or authorization.

## 8. DevOps, services and credentials

DevOps develops application build, test, packaging, delivery and deployment automation. Use the CI/CD provider selected by the project, such as GitHub Actions or Codemagic; consume its execution results rather than replace it.

- Continuous integration runs within approved project policy. Delivery to test/staging or registries may run automatically under approved policy and environment access.
- Production deployment requires explicit authorization of the release and target. Actions within it may run automatically, without redundant per-command approval.
- Build/signing providers, registries, targets, accounts and credentials are supplied as prerequisites. Distinguish external queue waits, failures and unavailable services. Do not repeatedly rebuild, poll or provision to hide a blocker.
- Credentials are stored outside source control using the selected environment credential mechanism, such as Windows Credential Manager. Required service access is described by the project's applicable services documentation or equivalent Factory project configuration, containing endpoint, environment, credential reference and expected configuration key, never secret values. A Work Request may use supplied service configuration directly; it does not require a Services.md file.
- Make prepared project service access available through the project's environment and credential mechanism, without task- or agent-specific service grants. Resolve credential values for the consuming application or tool, not the model. Do not expose secrets to LLM prompts, task records, logs, reports or source control. Development/test must not inadvertently consume production credentials or data. Keep the Factory's own data, credentials, unrelated host resources and read-only reference repositories outside ordinary project-write access. Use ordinary container isolation, not bespoke per-task file sandboxing.

## 9. Language

| Setting | Default | Scope |
|---|---|---|
| Documentation language | English | Project documentation, task/subtask definitions, acceptance criteria, technical reports and commit messages |
| Communication language | English | Owner-facing planning and Work Request conversation, progress, decisions, blockers, task comments and acceptance summaries |
| Code language | English | Source identifiers and code comments; preserve required external names |
| Engine internal language | English | State/error codes, MCP tool names, configuration keys and engine-generated protocol instructions |
| UI language | VS Code locale | Operator interface; independent of project documentation and communication language |

Documentation and communication language are independently configurable for the project. Built-in agent system prompts are supplied in English and remain fully editable in project profiles; the engine's protocol language is separate. Preserve source facts, literal code, external identifiers and stable machine-readable values. No translation agent or mandatory translation pipeline.

## 10. Execution and quality principles

- Prefer one meaningful outcome per task and direct implementation when a single role can complete it. Decompose only for genuinely distinct responsibilities, execution contexts or useful parallelism.
- Plan intended write paths, shared resources and real prerequisites. Use logical reservations to avoid concurrent conflicting edits; unrestricted project reading is not a reservation. Launch eligible independent work when capacity permits.
- Verify actual relevant changes against the assigned scope during code review. If an unexpected edit is found, identify and correct it before affected work is accepted; involve the Security Reviewer for security-related changes or violations. Do not introduce a separate security gate for every ordinary task, automatically discard changes or claim exact authorship when concurrent changes cannot be attributed reliably.
- The engine exposes what is running, what is waiting, why and what action is needed. The coordinator reacts to material events rather than running continuously without work. Unproductive retries, unexplained idle work and silent human waits are not normal operation.
- Pause, resume, machine restart and interrupted agent sessions are ordinary local development conditions. Preserve durable records and completed work; resume only what remains necessary through a simple, predictable mechanism.
- Use proportionate checks. Ordinary CRUD/UI/API changes need focused application tests, not enterprise-scale validation. External environment readiness is bounded network connectivity and, when required, an authorized handshake. No library-internal tests.
- Preserve approved criteria and required quality/security checks. Worker self-checks do not replace required independent verification. Review actual task output rather than every implementation subtask by default.
- Reuse valid evidence and run affected regressions. A third identical full regression after two clean runs requires concrete justification. Missing evidence is not success; report pass, fail, blocked and not run truthfully.
- Record important execution and decision events without bloating working documents and agent context. Do not create unnecessary tasks, approval steps, audits or reports.

## 11. Success

Measure verified software delivery and reasonable elapsed time, productive agent work, coordinator/planning overhead, blocked time, owner waits, utilization, effective parallelism, failed attempts and rework. Human waits and external queues must be identifiable separately from active work; overlapping agent durations are not additive elapsed time.

Task counts, model sessions, test counts, review counts and document length are not success metrics.

Validate a prepared project progressing through real planned implementation and a representative Work Request investigation-to-correction workflow with a usable VS Code operator interface. DelishPlate is a candidate: repository/environment preparation and AI PoC work are independent, and Factory consumes approved outputs. Never encode its specific technologies or phase numbers into the engine.

Architecture and implementation decisions follow the approved manifesto. Every proposed feature must serve the product purpose and justify its complexity.
