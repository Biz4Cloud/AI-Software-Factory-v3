# Implementation status

Target: v0.3.0. The approved design and task plan remain authoritative. This is the current implementation status, not a revision log.

## Verified platforms

| Platform | Targeted | Verified with live providers |
|---|---|---|
| Windows 11 + Docker Desktop 29.9.3 | Yes | **Yes**: real Claude Code 2.1.346 host sessions, real Docker worker containers, both user journeys through the CLI against the real engine |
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
| T08 — Prepared services and external continuation | BLOCKED | No authorized real service, credential consumer or non-production external job is available. Focused checks (environment credential resolution, TCP connectivity, uncertain submission, checkpoint continuation) pass; they do not replace the real handshake and job. |
| T09 — Task Plan Execution | ACCEPTED (Windows) | Raw-text plan imported, a real Planning session proposed two tasks, the owner applied and edited them, approved scope, and nothing ran before the explicit start. Both tasks reached reviewed delivery with test evidence. A task awaiting an owner decision did not stop an independent task; pause/resume kept the decision pending. |
| T10 — Work Request | ACCEPTED (Windows) | Real investigation produced findings and a proposal; the owner redirected it and a new proposal replaced it; source stayed unchanged until authorization; authorizing the superseded proposal was refused; the explicit approval ran one task to reviewed delivery. A findings-only request closed without tasks; starting a request while a plan was active was refused. |
| T11 — Extension shell, overview and task plan | BLOCKED | VSIX packaged and installed in VS Code 1.151.1. The extension's CLI client ran against the live engine (runtime, probes, plans, project, requests). **NOT RUN:** the native VS Code workflow (no UI automation available). |
| T12 — Work Request and decisions UI | BLOCKED | Same as T11. Decisions, requests and redirection were exercised through the same commands the UI calls, not through the UI. |
| T13 — Project settings and profiles UI | BLOCKED | Same as T11. Profile save, create and preview commands verified through the CLI; the editor UI is **NOT RUN**. |
| T14 — Agents, logs and measured reports | BLOCKED | Reports verified from the CLI against real runs (below); logs and failure reasons read from real sessions. **NOT RUN:** the UI report and agent views. |
| T15 — Package and verify | BLOCKED | Engine tarball, worker image and VSIX built and installed; latest regression: 46/46 engine and 3/3 extension checks on Windows; 45 engine checks passed and one Windows-only check was skipped in a Linux container. Both journeys completed through the CLI, not through VS Code, so the release criterion is not met. |

**v0.3.0 is not an accepted release.** Missing: native VS Code operation of both journeys (T11–T15), a real external service/CI job (T08), and any Linux or macOS live verification.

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
- The Windows `factory`/`claude` npm shims could not be started without a shell; the real executable is resolved.

## Known limitations

- Windows host sessions run inside a kill-on-close Job Object created through Windows PowerShell. If host policy blocks this (for example Constrained Language Mode), host sessions are reported unavailable with that reason.
- Linux and macOS: when the engine sees a session leader exit, it also stops the processes left in its group. A process that started its own session (`setsid`) is outside the group and is not found. If the engine itself was interrupted and the leader is already gone after the restart, ownership is unproven: the attempt stays BLOCKED until the leftover process is stopped manually and the runtime restarted.
- No macOS machine is available, so all macOS behavior is untested there. This includes reading `ps` start times in UTC, so that a time zone or daylight-saving change does not alter a recorded process identity.
- Windows process ownership uses PID plus creation time with a persisted descendant snapshot; it needs PowerShell/CIM and is verified on Windows only.
- Windows project credentials resolve from environment variables only. Linux uses `environment` and `secret-tool`; macOS uses `environment` and `keychain`.
- The worker image must contain Node.js. Remote Docker daemons are not supported.
- Factory's own development effort was not instrumented and cannot be reconstructed from Git dates.
