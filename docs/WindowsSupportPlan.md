# Windows 11 / Docker Desktop support plan

**Status:** Proposed; implementation awaits owner approval. Windows 11 with Docker Desktop becomes a supported Factory host. The existing Linux support is preserved. The current architecture is not extended: no native helper, sandbox, Compose stack or additional security layer.

## 1. Findings from code and environment inspection

| # | Finding | Evidence |
|---|---|---|
| 1 | The host runner is blocked on Windows by a `process.platform!=='linux'` guard. Process-group signalling uses `process.kill(-pid)`; process identity uses `/proc/<pid>/stat` and `boot_id`. | `src/runtime/process.ts`, `src/agents/session.ts` |
| 2 | `claude` is not resolved by `execFile` on Windows: the npm shim is `claude.cmd` (`ENOENT`). The real `claude.exe` under the package `bin` directory runs directly. The `factory` shim behaves the same (`factory.cmd` → `EINVAL`, `factory` → `ENOENT`). | Probe results |
| 3 | The host environment whitelist is case-sensitive (`PATH`, not `Path`) and omits `APPDATA`, `LOCALAPPDATA` and `PROGRAMFILES`. The Docker CLI whitelist omits `USERPROFILE` and `SYSTEMROOT`. | `envKeys`, `dockerEnvironment()` |
| 4 | The Docker probe rejects Windows and Docker Desktop. The Docker Desktop endpoint is `npipe:////./pipe/dockerDesktopLinuxEngine`; the code accepts only `unix:///`. The daemon reports `linux` / `Docker Desktop`. | `src/runtime/docker.ts` |
| 5 | Workers use `--network host` and `--user <getuid>:<getgid>`; `getuid` does not exist on Windows. The Task MCP URL is `127.0.0.1`. | `src/runtime/docker.ts`, `src/engine/server.ts` |
| 6 | A container reaches a host server bound to `127.0.0.1` through `host.docker.internal` (verified with the real worker image). The loopback MCP listener can stay unchanged. Claude Code 2.1.346 runs inside `factory-worker:0.3.0`. | Probe |
| 7 | The default `factory.cliPath` (`factory`) does not work from the extension on Windows (finding 2). Extension–engine connection is therefore not yet verified on Windows. | `extensions/vscode/src/core.cjs` |
| 8 | No Claude credential environment variable is set for workers. Host login state lives in the host home directory, which the worker design forbids mounting. | `worker/README.md` |
| 9 | `ImplementationStatus.md` claims Docker worker execution is verified on Linux only and that Linux has no blockers. No real Docker worker run exists on any platform. | `docs/ImplementationStatus.md` |

## 2. Approach

Linux behavior is unchanged; Windows is added through `process.platform` branches.

- **Process lifecycle:** `claude.exe` and `docker.exe` start through Node `spawn`. Process-tree termination uses the system `taskkill /PID <pid> /T /F`. Process identity is the PID plus process creation time (read with `Get-CimInstance Win32_Process` through `powershell -NoProfile`). On restart recovery, a matching identity is terminated; a mismatch means the PID was reused and no signal is sent, as on Linux.
- **Executable resolution:** `claude.exe` is located with `where.exe`, falling back to the package `bin\claude.exe` beside the `claude.cmd` shim; an explicit absolute path remains supported. The extension resolves the `factory` shim to `dist\cli\main.js` and runs it with Node (the existing `.js` branch).
- **Docker Desktop:** the probe accepts the `npipe://` endpoint with `Docker Desktop` and `OSType=linux`. On Windows the worker uses the default bridge network, the MCP URL `http://host.docker.internal:<port>/mcp`, and omits `--user`. Mounts stay under the shared `C:\Users\...` paths.
- **Credentials:** the existing environment mechanism (`CLAUDE_CODE_OAUTH_TOKEN` and equivalents) is reused.
- **Risk to verify first in WIN-02:** `git` inside a container on a bind-mounted Windows repository may report dubious ownership, and file ownership without `--user` must be checked. If needed, resolve with a single `safe.directory` environment setting.

## 3. Tasks

### WIN-01 — Windows Host Execution
- `src/runtime/process.ts`: Windows branch (`taskkill /T /F`, PID + creation-time identity, restart reconcile).
- `src/agents/session.ts`: remove the Windows probe guard, add executable resolution, make the environment whitelist case-insensitive with the Windows keys.
- `extensions/vscode/src/core.cjs`: `factory` shim resolution.
- **Real acceptance:** a real Claude Code host session (Planning and Coordinator profiles) starts and makes a real Task MCP call; logs and result are observed; a redirected read-only conversation continues; operator interruption and deadline terminate the real process tree; recovery after a runtime restart works.
- **Tests:** the three existing process tests run on both platforms; add one grandchild-process check to the deadline test. No other edge-case tests.

### WIN-02 — Docker Desktop Worker Execution (depends on WIN-01)
- `src/runtime/docker.ts`: npipe / Docker Desktop probe, Windows bridge network, `host.docker.internal` MCP URL, skip `--user`. `src/engine/server.ts` supplies the MCP URL per runner.
- Short bind-mount / git ownership spike (see section 2).
- **Real acceptance:** `factory-worker:0.3.0` runs Claude Code in a real container; the container makes a real Task MCP call to the host; a real source change is made in the test project (`factory-test-project`); after an interruption and a runtime restart there are no orphaned containers and no lost source changes; capacity and active slot counts are correct.
- **Tests:** one focused unit check for the Windows network and user arguments; the rest is the real Docker run.

### WIN-03 — Full Acceptance (depends on WIN-01 and WIN-02)
- Previously valid evidence (T01–T04, 41 engine checks, packaging) is kept and not re-run. If code changes, run the affected tests, then one final full regression.
- Complete the missing real acceptance for T05–T15 through the VS Code Extension:
  - **Scenario A (Task Plan):** import and planning session; task field, agent profile, model, system prompt and skill edits; scope approval and start; parallel independent tasks; a support agent inside a task; independent review, acceptance and Git commit; task, subtask and workflow durations.
  - **Scenario B (Work Request):** create the request; investigation; findings and proposal; redirection; explicit approval; code change, verification, independent review and Git delivery. Verify no unapproved source change during investigation.
  - **Operational checks:** human-decision wait and continuation; real agent logs and failure reasons; targeted retry; pause/resume; runtime restart and recovery; worker capacity and active slots; separation of elapsed time, agent time, parallelism and human wait.
- If no real external service or CI provider exists, T08 stays BLOCKED with the missing evidence recorded.
- Deliver updated packages, installation documentation and `ImplementationStatus.md`; record ACCEPTED, FAILED or BLOCKED per task.

## 4. Review findings included in the plan

1. **SKIP reporting:** the two process tests that do not run on Windows are reported as SKIP, not PASS (first WIN-01 step). After WIN-01 they run on Windows and the skip condition is removed.
2. **Incorrect Linux Docker statement:** remove "Docker worker execution verified on Linux only" and the "no Linux blockers" claim from `ImplementationStatus.md`. Docker worker execution is claimed only with WIN-02 evidence.
3. **Git test helper:** the `-c safe.bareRepository=all` fix applies only to the test fixture and is not evidence of Engine Git delivery. `ImplementationStatus.md` T07 states this separately. Real Engine Git delivery (reviewer-approved explicit-path commit, push where configured) is verified separately in WIN-03 on the test project.

## 5. Owner decisions required

1. **Worker Claude credential:** set a user environment variable `CLAUDE_CODE_OAUTH_TOKEN` (from `claude setup-token`) or an API key, then restart the runtime. Required before WIN-02. Not required for WIN-01 (host sessions use the existing `claude auth` login).
2. **Approved design documents:** `Architecture.md` (Worker runtime, Initial host target) and `ExecutionModel.md` (Implementation / assistance) describe Windows 11 / Docker Desktop as not a mandatory verification target. Updating only those statements requires explicit owner permission. `Operations.md` and `worker/README.md` need no permission.
