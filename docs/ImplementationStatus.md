# Implementation status

Target: v0.3.0. The approved design and task plan remain authoritative. This is the current implementation status, not a revision log.

## Verified platforms

| Platform | Targeted | Verified with live providers |
|---|---|---|
| Windows 11 + Docker Desktop 29.9.3 | Yes | **Yes**: real Claude Code 2.1.346 host sessions, real Docker worker containers, both user journeys through the CLI and through VS Code (UI automation) against the real engine |
| Linux + Docker Engine | Yes | Engine, domain, scheduler, MCP and POSIX process supervision checks from the earlier Linux run (T01–T04). The engine checks were re-run after the process-control changes in a Linux container (Docker Desktop), not on a native Linux host; no live Docker worker or Claude session |
| macOS + Docker Desktop | Yes | **NOT RUN.** The `ps`-based process identity (only its output parser is checked), the Keychain lookup and the Docker Desktop route are implemented and logically reviewed only |

Results on one platform are not assumed for another. Test host: Node.js 24.24.0, npm 11.14.1, Git 2.54.0, VS Code 1.151.1.

## Task acceptance

ACCEPTED means every criterion in `TaskPlan.md` that applies to the task was observed in a real environment on the platform stated. CLI runs use the real engine and real providers.

| Task | Status | Evidence |
|---|---|---|
| T01 — Runtime foundation | ACCEPTED (Linux) | Real Linux start/status/stop/restart, SQLite persistence, exclusive ownership. Engine also starts, serves and restarts on Windows. `da0bb539` |
| T02 — Task/workflow domain | ACCEPTED (Linux) | Independent review, six focused domain checks, runtime persistence. `4c26c415` |
| T03 — Project configuration/profiles | ACCEPTED (Linux) | Independent review, configuration and CLI/runtime checks. On Windows, profile model, prompt, skills and limits were edited, previewed and applied to later real sessions; a profile was created from a template. `e4b234a3` |
| T04 — Scheduler/Task MCP | ACCEPTED (Linux) | Conflict/dependency/assistance checks and real MCP SDK localhost calls. Windows: real Claude sessions called the MCP. Tool schemas now validate `result` and `checks[]` at call time. `93bb6bb3`, `31a7d06` |
| T05 — Claude Code host runner | ACCEPTED (Windows) | Real Claude Code host sessions (Planning and read-only Work Request investigation profiles) with real Task MCP calls; logs and results observed; owner redirection produced further read-only investigation attempts; operator interruption settled as CANCELLED; runtime stop during a live session settled as CANCELLED; process exit alone never completed a task. Process tree with a grandchild is terminated at the deadline and after a hard engine crash (recovery by recorded creation-time identity). A background process started by a real session through a short-lived shell was ended with the session, and a contained process tree ended when the engine was killed. **NOT RUN:** a Coordinator semantic-issue session and provider `--resume` (follow-ups ran as new attempts with context). `a82b8b2`, `e305ac8` |
| T06 — Docker workers and recovery | ACCEPTED (Windows Docker Desktop) | Real worker containers from `factory-worker:0.3.0` ran Claude Code, called the host Task MCP through the verified route and changed source. Two independent tasks ran concurrently in two containers; a DevOps specialist assisted a development task and the primary resumed without coordinator intervention; capacity 1 allowed one container with a visible CAPACITY wait. The engine was killed while a container ran: recovery removed it (no orphan, no reservation left, partial source preserved) and a targeted retry finished the task. Default capacity 10 was not stressed. `31a7d06` |
| T07 — Source evidence and Git delivery | ACCEPTED (Windows, local repository) | Real independent Code Review sessions approved exact candidates and commit messages; the engine committed only the intended paths for 10 delivered tasks. A rejected candidate (the task text contradicted its test) delivered nothing. Failed/partial delivery retry, stale candidates and the production-push block are covered by focused checks on local fixtures only; the fixture's `safe.bareRepository` setting is a test-helper fix and is not engine delivery evidence. **NOT RUN:** push to a real remote, review-driven correction cycle. |
| T08 — Prepared services and external continuation | ACCEPTED (Windows) | Temporary MySQL 8.0 and Redis 7.4 containers, authorized by the owner. A real worker wrote a store against both; its integration test ran, not skipped. Passwords reached the worker as environment variables and were found in no container argument, project file or data-home file. The worker submitted a report job run by the MySQL event scheduler, recorded its identifier and ended; the engine observed the job without any session, also across an engine restart, then a continuation wrote the result and the task reached a reviewed commit. A stopped service and a missing credential were reported. Uncertain submission is covered by the domain check. **NOT RUN:** a CI provider job. |
| T09 — Task Plan Execution | ACCEPTED (Windows) | Raw-text plan imported, a real Planning session proposed two tasks, the owner applied and edited them, approved scope, and nothing ran before the explicit start. Both tasks reached reviewed delivery with test evidence. A task awaiting an owner decision did not stop an independent task; pause/resume kept the decision pending. |
| T10 — Work Request | ACCEPTED (Windows) | Real investigation produced findings and a proposal; the owner redirected it and a new proposal replaced it; source stayed unchanged until authorization; authorizing the superseded proposal was refused; the explicit approval ran one task to reviewed delivery. A findings-only request closed without tasks; starting a request while a plan was active was refused. |
| T11 — Extension shell, overview and task plan | ACCEPTED (Windows) | Packaged VSIX driven by UI automation in VS Code 1.151.1 against the real engine. A Markdown plan was imported and prepared, a proposal applied, a task and its agent edited, scope approved and started; two tasks ran in parallel to reviewed commits. Nothing ran before the start. Pause/resume, runtime stop/start, unsaved-edit protection and stale data after an engine crash were observed. |
| T12 — Work Request and decisions UI | ACCEPTED (Windows) | Through the UI: a real investigation was redirected, only the new proposal could be authorized, source stayed unchanged before that, and the task reached a reviewed commit. A genuine agent question was answered in Decisions and followed in the code. A direct correction and a findings-only closure also completed. **NOT RUN:** owner acceptance of a task, phase or workflow in the UI. |
| T13 — Project settings and profiles UI | ACCEPTED (Windows) | Through the UI: a profile was created from a template, its model and prompt edited, previewed and observed in a later real session; capacity changed and an invalid value refused. An environment change was refused while work ran and applied only after pause, settlement and confirmed revalidation. Services and credential references were added, checked and services removed. |
| T14 — Agents, logs and measured reports | ACCEPTED (Windows) | UI report matched the engine metrics of the real plan run (parallel overlap, pause, owner wait); comparison and JSON export worked. Session input and logs were inspected; a running worker was interrupted, its container removed, and a targeted retry finished the task. **NOT RUN:** a specialist-assistance interval in the UI report. |
| T15 — Package and verify | ACCEPTED (Windows) | Engine tarball, worker image and VSIX built and installed; both journeys completed through VS Code. Latest regression: 74/74 engine and 30/30 extension checks on Windows; before external job setup was added to the extension, in a Linux container 71 engine and 27 extension checks passed, and the one Windows-only check of each was skipped. |

**v0.3.0 is accepted on Windows only.** Missing for the full release: live verification on Linux and macOS.

## Measured runs (Windows 11, real providers, CLI)

Times are engine-recorded; agent sum is the sum of attempt durations, agent wall is the union of their intervals. Owner wait counts only recorded owner decisions and acceptance; time spent in the Work Request conversation between investigation and redirection is not recorded as owner wait.

| Run | Workflow elapsed | Agent sum / wall | Peak parallel | Owner wait (owner-only) | Pause |
|---|---|---|---|---|---|
| A1 — plan with two independent tasks | 60.5 s (plus a 17 s Planning session, 13.5 s agent) | 66.4 s / 40.9 s | 2 | 0 | 0 |
| A2 — owner decision and specialist assistance | 133.6 s | 70.2 s / 61.3 s | 2 | 103.4 s (50.0 s) | 20.8 s |
| B — Work Request, investigate, redirect, approve, deliver | 93.4 s workflow, 97 s from creation | 66.1 s / 66.1 s | 1 | 0 | 0 |

Elapsed time is not agent effort: A1 shows two agents overlapping (66.4 s of agent work in 40.9 s of agent wall time); A2 shows owner waiting separated from agent work.

## Defects found and fixed in this verification

- Claude Code probe rejected a flag the CLI prints as `--system-prompt[-file]`.
- Worker agents submitted checks and review results that the domain rejected after their session ended; the Task MCP now validates the shape at call time so the agent can correct it.
- A container's Git saw false changes on a Windows working copy; the host-wide `core.autocrlf` is the container's global Git setting, and a repository's own setting takes precedence.
- An unreadable Windows process table or missing identity could read as "process gone"; it now leaves the attempt BLOCKED with its reservations. All supervised processes share one process-table query.
- A Windows background process whose parent shell had exited could survive a session that was reported settled; host sessions now run inside a Job Object.
- On Linux and macOS a background process left by an exited session leader kept the attempt BLOCKED; its process group is now stopped.
- Planning proposals used invalid field values and could not be applied afterwards; plan and Work Request proposals are now checked when submitted, so the agent can correct them.
- A reviewer omitted the candidate digest and the task waited silently. Reviews and checks are now validated when submitted, and a verification that ends without the required result is shown as BLOCKED (`VERIFICATION_INCOMPLETE`).
- A run that corrected a rejected result was not told why it was sent back, so it could submit the same result again. It now receives the review findings, the failed checks and the reason.
- Claude Code could defer the Factory task tools, and a run then ended without submitting. They are now always loaded. Both cases were found and tried with real agents.
- A service on the host's `localhost` passed the connectivity check but was unreachable from a bridge-network worker, and `host.docker.internal` failed the check but worked in the worker. Bridge workers now receive the reachable address, and the check treats `host.docker.internal` as the host.
- The extension's periodic refresh closed expanded sections, and clicks during a running command were ignored silently. Refreshes now replace only the content; a running command is shown, a view change is queued and any other click is reported as not applied.
- The Windows `factory`/`claude` npm shims could not be started without a shell; the real executable is resolved.

## Extension redesign

All pages and the left menu use the approved design. Verified on Windows in VS Code 1.151.1:

- One Work Request ran through the new pages with real agents: created, investigated, authorized, built, reviewed and committed. During the live run the open log followed its end, an opened section stayed open and neither the run card nor the production line was redrawn.
- Every page was opened with a sample engine in the dark, light and both high-contrast themes and at a page width of 380 px: no page scrolled sideways and no enabled text had a contrast below 4.5:1.
- Every engine command the previous version used is still used.
- After an independent review: cancelled work no longer keeps a plan open and a plan or request can be cancelled with its running agents; a run that ended without a result continues after the awaited answer or can be started again; a rejected assembled result waits for a corrected subtask; a phased plan stays open; stopped deliveries and waiting acceptances are named; settings changes leave delivered tasks alone. With real agents in VS Code: a push to a missing remote was shown, corrected and retried to delivery, and a plan was cancelled while its agent ran. The other cases ran only as checks (`tests/owner-flow.test.mjs`).
- After the remaining findings of that review: a repository must be configured by its top folder; the last submission of a run counts; files of a result in review are held back from other work; files changed outside the approved scope stop the submission until they are undone or the owner keeps them; changes of hundreds of files and short Git locks no longer stop a delivery; a review ended by a runtime stop starts again; a missing independent reviewer is named; the owner can settle an issue that the coordinator could not; workers are confirmed once Docker answers again; secrets are also redacted in their JSON form. In VS Code with real agents: an unexpected file was shown and kept, the runtime was stopped during the review, and the task was still reviewed and delivered. The Docker recovery ran against a real container. The other cases ran only as checks. **NOT RUN:** the correction of an uncertain external job in the UI.
- External systems and production permissions are managed in the extension. In VS Code with a real agent and a harmless release script: the status command was added and tried, one release was allowed, the agent found the permission by itself, released its slot while it waited, continued after the job succeeded, and the task was reviewed and delivered. **NOT RUN:** a real provider and a real production target.
- A data home could get a port that Windows had reserved (49677–49976 on the test computer), and its engine then never started. It was found because one engine check failed very rarely. Ports now stay below 49152; the few data homes above it get another port, so stop their engine before updating.
- Agent profiles can be deleted, and a changed model name is checked with Claude before it is saved. Tried in VS Code with a separate engine and real Claude answers for a valid and a misspelled name. The check uses the login of this computer; **NOT RUN:** a model that this login may use but the worker token may not.
- **NOT RUN** with real agents in the new pages: a Task Plan from import to delivery, an owner question, interrupting and retrying a run, and a settings change that affects tasks. They are covered by checks and, except interrupting and retrying, were viewed with the sample engine.

Engine additions the extension uses:

- `delivery changes`: files and added/removed line counts of a task's submitted change; with `repoId` and `path`, the diff of one file (cut at 256 KiB).
- Owner decisions: an option may be a label with a description, and `recommendedOption` must be one of the labels. Plain text options and existing records are unchanged.
- `overview get`: runtime, workflow, tasks with waiting reasons, pending decisions and running agents in one read.

## Known limitations

- Windows host sessions run inside a kill-on-close Job Object created through Windows PowerShell. If host policy blocks this (for example Constrained Language Mode), host sessions are reported unavailable with that reason.
- Linux and macOS: when the engine sees a session leader exit, it also stops the processes left in its group. A process that started its own session (`setsid`) is outside the group and is not found. If the engine itself was interrupted and the leader is already gone after the restart, ownership is unproven: the attempt stays BLOCKED until the leftover process is stopped manually and the runtime restarted.
- No macOS machine is available, so all macOS behavior is untested there. This includes reading `ps` start times in UTC, so that a time zone or daylight-saving change does not alter a recorded process identity.
- Windows process ownership uses PID plus creation time with a persisted descendant snapshot; it needs PowerShell/CIM and is verified on Windows only.
- Windows project credentials resolve from environment variables only. Linux uses `environment` and `secret-tool`; macOS uses `environment` and `keychain`.
- The worker image must contain Node.js. Remote Docker daemons are not supported.
- Factory's own development effort was not instrumented and cannot be reconstructed from Git dates.
