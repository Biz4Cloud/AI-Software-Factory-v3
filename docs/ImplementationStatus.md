# Implementation status

Target: v0.3.0. The approved design and task plan remain authoritative. This is the current implementation status, not a revision log.

| Task | Status | Current evidence |
|---|---|---|
| T01 — Runtime foundation | Accepted | Real Linux start/status/stop/restart, SQLite persistence and exclusive runtime ownership. `da0bb539` |
| T02 — Task/workflow domain | Accepted | Independent review and six focused domain checks; actual runtime persistence. `4c26c415` |
| T03 — Project configuration/profiles | Accepted | Independent review; three focused configuration and actual CLI/runtime checks, including explicit targeted revalidation. `e4b234a3` |
| T04 — Scheduler/Task MCP | Accepted | Independent review; conflict/dependency/assistance checks, real official MCP SDK localhost calls and engine command boundary. `93bb6bb3` |
| T05 — Claude Code host runner | Implemented, acceptance BLOCKED | Independent review; build and six affected checks passed (7.16 s, including actual OS subprocess supervision and actual localhost MCP). Runtime probe reports Claude Code executable unavailable; no authenticated agent session, real provider resume or model-mediated MCP call verified. `290806d0` |
| T06 — Docker workers and recovery | Implemented, acceptance BLOCKED | Independent review; focused worker mapping, assistance/decision continuation and runtime restart checks passed. Actual Docker capability probe reports executable unavailable; real container code change, model-mediated MCP and interruption/restart evidence pending. `82066c44` |
| T07 — Source evidence and Git delivery | Implemented, acceptance BLOCKED | Actual Git repositories: explicit-path commit, independent review binding, stale candidate (including empty), preserved unrelated staging, partial multi-repo retry and production push block. 14 affected checks passed. Real Claude review of a worker change unavailable. `f55a9de1` |
| T08 — Prepared services and external continuation | Implemented, acceptance BLOCKED | Independent integration review, real local TCP/consumer environment check and bounded local status-command fixture. Uncertain submission handling, credential diagnostics and checkpoint continuation verified with focused checks. Real authorized provider operation and prepared project service/credential consumer unavailable. `c3abf7a5` |
| T09 — Task Plan Execution | Implemented, acceptance BLOCKED | Independent review; structured/raw import, atomic draft edits, selected scope approval, explicit start and plan progress. Three focused plan tests and real engine/CLI draft/import/start passed. Actual planning/worker delivery unavailable. `30939635` |
| T10 — Work Request | Implemented, acceptance BLOCKED | Independent review; investigation and redirection, explicit proposal authority, direct fix, no-task closure and single active workflow. Five affected checks plus actual CLI findings closure and approved-only direct fix passed. Real Claude investigation and reviewed delivery unavailable. `fb75b519` |
| T11 — Extension shell, overview and task plan | Implemented, acceptance BLOCKED | Independent logical review, structured CLI transport and task definition form checks passed. Native VS Code and actual provider workflow unavailable. `08ef5c5d` |
| T12 — Work Request and decisions UI | Implemented, acceptance BLOCKED | Independent logical review; explicit proposal authority, direct correction, investigation redirection, findings-only closure, decision answer and evidence links. Syntax checks passed; real VS Code workflow unavailable. `b299e915` |
| T13 — Project settings and profiles UI | Implemented, acceptance BLOCKED | Independent schema and logical review. Repository/service/reference and profile settings, material revalidation, saved task/request context preview. Syntax and typecheck passed; live VS Code and subsequent provider session unavailable. `6d8e640a` |
| T14 — Agents, logs and measured reports | Implemented, acceptance BLOCKED | Independent review; seven focused checks passed (19.62 s), including actual engine/CLI report retrieval, interval arithmetic and targeted helper retry. Native VS Code and real parallel provider workflows unavailable. |
| T15 — Package and verify | Pending | Real target-environment validation remains outstanding. |

No Docker, Claude Code authentication, external services or GUI have been installed or simulated for verification. This is not an accepted v0.3.0 release. Ordinary process supervision is verified on Linux only.
