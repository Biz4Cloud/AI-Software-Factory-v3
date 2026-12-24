# AI Software Factory — Operator Experience

**Status:** Approved operator experience baseline for v0.3. Changes to approved operator experience decisions require an explicit owner decision. Governed by the approved [Manifesto](Manifesto.md), [Architecture](Architecture.md), [Task Model](TaskModel.md) and [Execution Model](ExecutionModel.md).

## 1. Operator principles

A single-project VS Code extension is the primary operator interface. It uses the local engine's structured CLI commands and data; neither the extension nor the CLI owns another lifecycle. The operator must be able to start work, inspect actual progress, diagnose a blocker, answer a question and review results without opening a second LLM session.

- Factory has two distinct entry points: Task Plan Execution and Work Request. One workflow executes at a time; drafts and queued requests may be recorded.
- Show actual work, status, elapsed time and the next action. Do not use technical state codes alone, artificial progress percentages, fabricated estimates or generic waiting labels.
- Follow VS Code theme, locale and accessibility conventions. UI localization is independent of project documentation/communication languages. Show the active project without a multi-project picker.
- Ordinary operation requires no repeated permission dialogs. Explicit owner decisions remain necessary where the approved policy requires them. Emergency actions and destructive operations require a clear consequence/confirmation.
- Wireframes below define information hierarchy and interaction, not final pixel-level visual design. Names and values are illustrative.
- The owner approved the visual design on 2026-12-24. One colour stands for one work state on every page (queued, building, in review, delivered, waiting for the owner, blocked) and always comes with an icon and a word. Light, dark and high-contrast themes are supported; high contrast uses the colours of VS Code.
- An automatic refresh changes only what differs. Open sections, the reading place, the selected tab, focus and unsaved edits stay as they are. Open sections, the Settings tab and the run filter are also kept when VS Code restarts.

## 2. Navigation and overview

Use one Factory Activity Bar entry, a concise status/navigation sidebar and a primary editor-area view. Keep runtime controls distinct from workflow controls; do not require separate project registration/activation rituals for a prepared single project.

```text
 FACTORY                            DELISHPLATE
 Runtime: Running                   Workers 3/10  |  Decisions 1
 ┌ Overview ────────────────┐       PHASE 0  •  Task Plan          [Pause]
 │ Task Plan     3/7        │       Tasks 3/7  █████░░░░░   Elapsed 42m
 │ Work Requests            │       Current activity: 3 agents working
 │ Decisions     1          │       ┌ Needs your decision ────────────────┐
 │ Agents & Logs 3 active   │       │ F0-T04 · Select API response policy  │
 │ Reports                  │       │ Waiting 4m                   [Open] │
 │ Settings                 │       └─────────────────────────────────────┘
 └──────────────────────────┘       Running       Agent       Elapsed   Status
                                    F0-T03        Backend     12m       Build
                                    F0-T05        Frontend     7m       Writing
                                    F0-T06        Reviewer     2m       Review
                                    [New Work Request] [Open Task Plan]
```

The left menu shows live state: the runtime, a waiting question with its age, plan progress, waiting decisions and the agents working now. It stays correct while the main page is closed.

Overview is the default operational screen. The active workflow is drawn as a production line with four stations: Queued, Building, In review and Delivered. Waiting questions, results that wait for the owner's acceptance and blocked tasks stand above it. A stopped delivery shows its reason and can be tried again from the task. Show only the authorized active workflow's task/phase progress; count top-level tasks once, subtasks separately. Future phases outside authorization are visible in plan detail, not included in current progress. Show next actionable decision or blocker even when no agents run. Differentiate runtime stopped/unreachable, workflow paused, waiting for owner, external job, dependency, capacity, reservation and failure. Show last meaningful event and when status was refreshed. A transient refresh failure retains prior data marked stale, never falsely shows zero active workers. Use structured health/diagnostic details on demand: engine version, liveness, MCP responsiveness, current process/container identities and relevant errors, without an LLM. Runtime start/stop/emergency controls appear in overview's runtime section; emergency controls are not the primary workflow action.

## 3. Task Plan Execution

Import or select the proposed source Task Plan, link relevant project inputs, and request planning. Show prepared executable scope and its unresolved decisions before approval. The owner can inspect and directly edit imported and prepared task/subtask definitions in the extension. Import creates an editable engine-managed draft, with a reference back to the input document; it does not require editing or re-importing the source Markdown to change a field. Planning respects owner edits and proposes material changes visibly rather than silently overwriting them. Distinguish a prepared draft awaiting approval/start from an execution-eligible READY task. Approval and explicit start are distinct actions; allow approving/starting selected phases or task scope without silently approving future work. Apply amendments only to affected authorized work; preserve completed records and avoid wholesale re-planning.

```text
 TASK PLAN     DelishPlate                           [View source]
 Planning: ready to approve     Selected scope: Phase 0 (7 tasks)
 ┌ Scope ──────────────────┐   ┌ F0-T03 · Recipe API ───────────────────┐
 │ Phase 0      0/7         │   │ Description · Scope · References        │
 │   T01  DRAFT             │   │ Deliverables · Acceptance criteria     │
 │   T02  DRAFT · needs T01 │   │ Dependencies: T01                       │
 │   T03  DRAFT · needs T01 │   │ DIRECT · Primary Backend · Contributors │
 │ Phase 1      Not approved│   │ [Edit definition]                    │
 └──────────────────────────┘   └─────────────────────────────────────────┘
 [Approve selected scope] [Start approved work]
```

When running, replace approval actions with relevant pause/resume controls and display actual task states, activity, dependency reasons, elapsed time and outcome. Task selection opens the same editable definition view. Unapproved drafts can be edited directly and saved; the engine validates dependencies, scope and profile references. For approved work, an edit is applied through the existing affected-work amendment rules: changes within already authorized work do not require a redundant approval; material changes require explicit approval of the affected scope. Settle affected active attempts before applying changed definitions. Preserve unchanged accepted work, task identity and historical execution records. The owner can request a correction, cancel authorized unfinished work or explicitly reopen justified active work; no hidden mutation of running definitions or historical outcomes.

## 4. Work Requests

Provide a conversation-first workspace, not a mandatory planning form. Start by reading relevant project context and showing a concise useful status when appropriate. A user describes a problem or authorized routine fix in natural language. Investigation retains facts, hypotheses, alternatives, rejected suggestions, owner direction and evidence. No source writes until explicitly authorized. Record a request while another workflow is active; to start it, finish the active workflow or pause and settle it safely. Show this prerequisite rather than starting a competing investigation/implementation workflow.

```text
 WORK REQUESTS     [New request]
 Requests: WR-018 · Slow recipe list                     INVESTIGATING
 You: The recipe list becomes slow. Investigate.
 Factory: The measured delay is mainly query execution. Evidence […]
          Option A: revise query shape. Option B: add index.
 You: Do not add an index; investigate the query.
 Factory: Proposed solution: revise the query, retain existing indexes.
 ┌ Proposed implementation ─────────────────────────────────────────────┐
 │ Outcome and scope · Expected behavior · Material risks · References  │
 │ [Authorize this solution] [Continue investigation] [Close findings]   │
 └──────────────────────────────────────────────────────────────────────┘
 [Describe a problem or redirect the analysis…]                  [Send]
```

Authorization is tied to the specific visible proposal, not an unrestricted approval or implicit action from a chat message. A clearly specified routine fix with explicit authorization can proceed without a second planning approval; the UI supports an explicit implementation-authority action at intake. On authorization, show the resulting task(s) and common task status/evidence in the conversation context. A findings-only request closes without fake completion tasks. On delivery, show result, changed files, review, checks and commit/push outcomes. The owner may inspect, give feedback, request review or continue the discussion; no automatic requirement for human acceptance unless specified.

## 5. Task details and decisions

Use the same task detail for either workflow. Separate the work definition from operational records. A DIRECT task may list contributing agents and assistance attempts without synthetic subtasks. A DECOMPOSED task shows its actual children.

```text
 F0-T03 · Recipe API                     IN_REVIEW · 18m elapsed
 Primary: Backend                        Contributor: DevOps
 [Evidence] [Definition] [Activity] [History]
 AC-01  PASS      CRUD behavior                 [Evidence]
 AC-02  PASS      Collection ownership          [Evidence]
 Review          Code Reviewer · reviewing     2m
 Assistance      DevOps · build issue resolved  4m
 Git             Review pending; no commit yet
 [View changed files] [Open related logs] [Request correction/review]
```

A task opens with Evidence: criterion results, the submitted change with the diff of each file, the review and where the task stands. Definition holds the editable fields. Activity lists the runs and what the agents reported. History is the chronological record of owner actions, agent work and reviews, with earlier submissions. An approved definition is amended in the same form: the reason and the explicit authorization are given there.

Expose all 14 task-definition fields with the same form for imported plan tasks, Work Request tasks and subtasks. Editable fields include title, description, references, scope, exclusions, deliverables, acceptance criteria, dependencies, execution mode, primary/contributing profiles, review requirements and human acceptance. Preserve the stable Task ID as the read-only identity after creation. Use clear Save/Cancel actions, validation feedback and the affected-work amendment behavior above. In the same detail view, expose actual participants, attempts, comments, issues, decisions, changed paths, submissions and criterion results as execution records, not editable definition fields; show separate task/subtask elapsed and attempt time. Failed checks, interrupted work and uncertain attribution are explicit. Link relevant diffs/logs and actual commit records per repository. Owner acceptance action appears only when required and the relevant evidence is available, on the task, phase or workflow detail as applicable; use the same acceptance operation, without adding synthetic tasks. Do not show fake success while delivery is pending.

```text
 DECISIONS    1 waiting
 F0-T04 · Choose API response behavior                         Waiting 4m
 Question: […]
 Evidence: [Open]     Options: A / B     Recommendation: A
 [Answer A] [Answer B] [Write alternative / clarify]
 Affects: F0-T04, F0-T07     Independent work continues
```

A decision contains the actual question, options, recommendation, evidence, affected work and waiting duration. Allow a direct answer or clarification; retain the answer and relevant rejected alternatives. Display answered decisions in history without re-prompting. Do not overload the operator with routine code choices or ordinary access requests. An actionable blocker without a semantic decision links to the missing prerequisite, failed command or relevant logs instead of manufacturing an owner approval.

## 6. Agents and diagnostics

List active, waiting and recent attempts, including planning and coordination separately from worker capacity. Show useful activity and associated work, not hidden model reasoning. A worker waiting for assistance that has yielded is not counted as an active slot.

```text
 AGENTS & LOGS                                  Workers 3/10
 [All] [Running] [Waiting] [Completed] [Failed]
 Agent         Model       Task     Activity       Elapsed
 Backend       [profile]   T03      Running build   12m
 DevOps        [profile]   T05      Assistance       4m
 Coordinator   [profile]   —        Idle / no issue   —
 ┌ Selected attempt ───────────────────────────────────────────────────┐
 │ Last activity: build started 12:04   Deadline: configured           │
 │ Session messages / tool events / stdout & stderr / exit reason       │
 │ [Open task] [Copy diagnostics] [View available logs]                  │
 └─────────────────────────────────────────────────────────────────────┘
```

Show attempt state, started/ended times, profile/model, execution context, last activity and actual failure/timeout reasons, with related decision, prerequisite or reservation. Inspect effective session inputs and recorded output without exposing credentials or claiming access to provider-private reasoning. Allow an authorized retry of an actionable failed attempt and a targeted safe interruption where necessary; no duplicate active sessions or blind automatic retries. A coordinator which exits without resolving an issue is shown as nonproductive, not as completed work. The owner can settle such an issue with an own answer; another attempt is offered only while the retry limit allows it. An external job with an uncertain result is corrected on the page of its task: add its reference at the provider, or check it again.

The systems that run external jobs are set up under Services in Settings: the owner enters a command that only reads a status, and can try it with a known job. A production release is allowed on the Activity tab of its task, for one system and one exact target, after a separate confirmation. It is valid for one release, can be taken back until it is used, and is shown to the agents of that task only.

## 7. Project settings and agent profiles

Settings contains project repository paths and approved baselines, current environments/services and credential reference/availability, agent profiles, worker capacity (default 10), session/deadline options, language and delivery/review policy. A repository is added by choosing its folder; its branch and latest commit are read from Git. Its card says whether the next run can start and offers the one step that corrects it: approve the latest commit when it was not made by Factory, or work on the branch the folder is on. No multi-project registry, separate service-control panel or infrastructure provisioning steps. Show missing prerequisites and their owner action. Use the existing credential mechanism; show references and presence/diagnostic status, not values. Let the owner manage credentials through the selected mechanism, not a new Factory secret store.

```text
 SETTINGS          [Project] [Services] [Agent Profiles] [Execution]
 Agent Profiles            ┌ Backend Developer ────────────────────────┐
 Planning                  │ Template: Development     Enabled [x]     │
 Coordinator               │ Model: [configured model]                │
 Backend Developer         │ Role / responsibilities / description       │
 Frontend Developer        │ Execution context / limits / tool prefs    │
 Code Reviewer             │ Skills: [Select or add project reference]  │
 [New from template]       │ FULL SYSTEM PROMPT  [Reset to template]    │
                           │ [editable multiline prompt]                │
                           │ [Preview effective context] [Save]          │
                           └────────────────────────────────────────────┘
```

All profiles, including Planning, Coordinator and reviewers, expose the complete editable role prompt. The owner can create profiles from templates and edit supported properties, enable/disable, select skills and reset default prompts directly in Settings. Project, service-reference, worker capacity, language, review and Git/delivery settings are editable through the same UI, with Save/Cancel and validation. Do not require manual JSON/YAML edits, an external LLM, or re-creation of a profile to change an ordinary setting. Keep stable profile identity when editing an existing profile. A profile can be deleted after a confirmation, but not while unfinished work names it; finished runs keep the profile they recorded. A changed model name is checked with one minimal Claude request, using the login of this computer, before it is saved: an unknown name is saved only after a warning, and a check without an answer does not block saving. Task definition editors select or change assigned profiles; profile properties themselves remain project configuration, not duplicated per-task fields. Preview exact Factory-supplied instructions/context for a selected task or request; show engine protocol context separately. No hidden additional role override or secret preview. Ordinary profile and capacity edits affect subsequent launches. For repository/baseline, shared service environment or material review/delivery policy changes, show affected work and apply the Execution Model's safe pause/settlement and targeted revalidation before the change takes effect. Existing tasks with unavailable profiles expose a configuration blocker instead of silent model/profile substitution. The extension should show configured worker capacity, active count and ordinary repository commit/push policy (not a permission matrix).

## 8. Reports

Reports are part of the initial operator experience, not a later optional dashboard. Select a workflow run, phase/task scope and time window; offer a compact summary, actual task/subtask durations and timeline of active agent attempts, coordination and waits. Completed runs remain inspectable. Compare two runs or scopes side by side only using actual measured data and clearly labeled scope differences. Avoid arbitrary performance scores.

```text
 REPORTS   [Task Plan run 02] [Compare run 01]         [Export data]
 Wall elapsed      Agent effort sum       Owner wait     Coordinator
 01:42             02:18                  00:08          00:06
 Factory elapsed excluding owner-only wait: 01:34
 Task / subtask       Wall    Agent sum   Queue   Owner   External
 F0-T03               18m       22m        2m      0m       0m
   T03.1               9m        9m        1m      0m       0m
   T03.2              12m       12m        2m      0m       0m
 Timeline :   Backend      ██████████
              DevOps           ████
              Reviewer                 ███
              Owner wait  ░░
```

Show elapsed from actual start to end/current time, separately from pre-start queue. Include planning/investigation/coordination even when no worker is active; show available profile/model at attempt level. Report worker sum and overlap, external queue/operation waits, decisions, retries and pause intervals. Elapsed with owner-only waiting excluded subtracts only intervals wholly blocked on owner action, not concurrent useful work; retain total owner-wait time as a separate measure. Do not add overlapping durations as wall time or present unsupported time allocation. Export the same structured report data through the CLI/UI (no external reporting service).

## 9. Command surface and interaction boundaries

The proposed CLI separates runtime, workflow and task commands; names below define the intended operations (detailed argument schemas belong to implementation). All reads return structured state; mutation results distinguish requested, started, settled and failed, including errors and next action.

| Command group | Operations |
|---|---|
| runtime | status, start, stop, emergency stop, doctor |
| project | show, configure, check prepared inputs |
| plan | prepare/import, show, edit draft definitions, approve scope, start, propose/apply authorized amendment |
| work-request | create, discuss, inspect, authorize solution, close findings |
| workflow | show, pause, resume, cancel authorized work (running agents are stopped first), finish a plan without its unapproved tasks, record required phase/workflow owner acceptance |
| task | list, show, edit definition under amendment rules, inspect evidence, request correction/review, reopen/cancel where valid, record required owner acceptance |
| decision | list, show, answer |
| attempt | list, show, logs, interrupt, retry when eligible |
| profile / services | list, show, edit configuration, inspect/preview, check credential reference availability |
| report | summary, task/subtask timings, timeline, compare, export |

The CLI can operate without VS Code; the extension can operate without a separate LLM. A stopped runtime can still be configured and started through CLI using the same domain services with exclusive state ownership (or by starting the sole engine for the operation). Do not spawn parallel runtime instances or introduce an offline client database writer. The extension reads live engine state and bounded updates on a responsive cadence; long operations must not freeze navigation. Preserve the current selected view across refresh. Show true command results and stale/unavailable state rather than optimistic completion. Engine validates operation eligibility and authority regardless of client; no UI-only state transitions or direct SQLite writes. Installation, prerequisites and packaging instructions remain separate operational documentation.

## 10. Initial usability verification

Use a real prepared project and demonstrate two primary user journeys: approve/start a Task Plan and observe progress until delivery; investigate a Work Request, redirect the recommendation, authorize a correction and observe verified delivery. Confirm operator can identify a blocker, answer an owner decision, inspect actual attempt logs, pause/resume safely, edit imported task fields before approval, change an assigned agent, edit a profile prompt and project settings, and read actual task/subtask elapsed time and report comparisons. Cover only representative failure/recovery cases, not exhaustive permutations of screens.
