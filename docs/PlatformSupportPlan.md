# Platform support plan

**Status:** Implemented (PLT-01, PLT-02) and verified on Windows 11 with Docker Desktop; PLT-03 acceptance is recorded in [ImplementationStatus.md](ImplementationStatus.md), where native VS Code operation, Linux re-verification and macOS remain NOT RUN. Linux, Windows 11 and macOS are targeted host platforms. Worker containers remain Linux containers. The current architecture is not extended: no generic platform framework, native helper, new sandbox, Compose stack or additional security architecture. A remote Docker daemon is out of scope; the daemon must be local to the host that owns the project paths.

## 1. Targeted versus verified platforms

| Platform | Targeted | Actual verification today |
|---|---|---|
| Linux (Docker Engine) | Yes | Engine, CLI, domain, scheduler, MCP and Linux process supervision checks (T01–T04 accepted). No real Docker worker run on any platform. |
| Windows 11 (Docker Desktop) | Yes | Engine and CLI run; Node 24, Git, Claude Code 2.1.346 (authenticated), VS Code, Docker Desktop 29.9.3; worker image `factory-worker:0.3.0` builds; container-to-host reachability probe passed (finding 6). No agent session or worker run. |
| macOS (Docker Desktop) | Yes | None. |

A result on one platform is never assumed for another. `ImplementationStatus.md` records only actually verified platforms.

## 2. Findings from code and environment inspection

| # | Finding | Evidence |
|---|---|---|
| 1 | The host runner is blocked by a static `process.platform!=='linux'` guard. Process-group signalling is POSIX (`process.kill(-pid)`), but process identity and group enumeration read `/proc` and `boot_id`, which exist only on Linux. | `src/runtime/process.ts`, `src/agents/session.ts` |
| 2 | On Windows `claude` is not resolved by `execFile`: the npm shim is `claude.cmd` (`ENOENT`); the real `claude.exe` under the package `bin` directory runs directly. The `factory` shim behaves the same (`factory.cmd` → `EINVAL`, `factory` → `ENOENT`). | Probe results |
| 3 | The environment whitelists are case-sensitive (`PATH`, not `Path`) and omit Windows variables (`APPDATA`, `LOCALAPPDATA`, `PROGRAMFILES`, and `USERPROFILE`/`SYSTEMROOT` for the Docker CLI). | `envKeys`, `dockerEnvironment()`, `credentialEnvironment()` |
| 4 | The Docker probe rejects by host OS and daemon name: non-Linux hosts, Docker Desktop and rootless are refused; only a `unix:///` endpoint is accepted. Docker Desktop on Windows uses `npipe:////./pipe/dockerDesktopLinuxEngine` and reports `linux` / `Docker Desktop`. | `src/runtime/docker.ts` |
| 5 | Workers always use `--network host` and `--user <getuid>:<getgid>`; `getuid` is absent on Windows. The Task MCP URL is `127.0.0.1`. | `src/runtime/docker.ts`, `src/engine/server.ts` |
| 6 | **Probe:** a container reaches a host server bound to `127.0.0.1` through `host.docker.internal` (Docker Desktop, Windows, real worker image). The loopback MCP listener can stay unchanged. Claude Code 2.1.346 runs inside `factory-worker:0.3.0`. | Probe |
| 7 | The default `factory.cliPath` (`factory`) does not work from the extension on Windows (finding 2); extension–engine connection is not yet verified there. | `extensions/vscode/src/core.cjs` |
| 8 | No Claude credential environment variable is set for workers. Host login state lives in the host home directory, which the worker design forbids mounting. | `worker/README.md` |
| 9 | Service credential lookup supports only `environment` and Linux `secret-tool`; other mechanisms report unsupported. | `src/project/services.ts` |
| 10 | `ImplementationStatus.md` claims Docker worker execution is verified on Linux only and that Linux has no blockers. No real Docker worker run exists on any platform. | `docs/ImplementationStatus.md` |

## 3. Approach

Prefer a real capability check to an OS name. Put OS-specific behavior only in the modules that need it; Linux behavior is preserved.

- **Process control capability:** replace the static guard with a check that the platform's mechanism is usable (listed below). If it is not, report an actionable BLOCKED reason.
- **Docker capability:** accept any reachable **local** daemon that reports Linux containers; do not match OS names or "Docker Desktop". Local means a Unix socket or a Windows named pipe from the Docker CLI context; `tcp://`, `ssh://` and other remote endpoints are refused with a reason.
- **Container-to-host route:** chosen by a real connectivity check, not by OS. Candidates in order: host network with `127.0.0.1` (current Linux behavior), then default bridge with `host.docker.internal`. A one-off container from the configured worker image sends an unauthenticated POST to the engine's existing `/mcp` URL; the route is accepted only if the answer is the Factory MCP rejection (HTTP 401 with the Factory JSON-RPC "Invalid or expired attempt credential" error), so an unrelated listener or a proxy error page is not accepted. The first working candidate is used; if none works, the worker is blocked with that reason. No new endpoint.
- **Capability caching:** the daemon, image and route result is computed by the existing probe (runtime start, image setting change, explicit `session workerProbe`), stored in the probe result and reused by every worker start. It is not repeated per worker.
- **Process identity records:** the PID and process creation identity needed for Windows recovery, plus a descendant snapshot, are stored in the existing process execution record (`identity`, `tree`); there is no separate monitor. The snapshot is refreshed by a single low-frequency timer per supervised process on Windows only and when the leader exits. Recovery is verified in the real interruption/restart scenario.
- **UID/GID:** `--user` is passed only when the host has `getuid` and the daemon is a native Linux engine. Desktop daemons (VM file sharing) omit it. Verified by the spike in PLT-02.

## 4. Tasks

### PLT-01 — Host Execution and Credential Support
- **Process lifecycle:** keep POSIX process groups on Linux and macOS (`detached` makes the child a group leader).
  - Identity and group membership: Linux keeps `/proc`; where `/proc` is absent (macOS) use `ps` (`-o pid=,pgid=,lstart=,stat=`), selected by capability.
  - Windows has no process groups: use `taskkill /PID <pid> /T /F` and a descendant snapshot (PID + creation time via `powershell -NoProfile` `Get-CimInstance Win32_Process`), refreshed while the process runs and again when the leader exits. This lets remaining descendants be terminated after the leader has exited, so none are left orphaned. A descendant that cannot be proven owned (PID reuse, creation time mismatch) is never signalled and settles as BLOCKED, as on Linux.
  - Windows host sessions start through a small Windows PowerShell wrapper that joins a kill-on-close Job Object (no native helper or dependency), so a background process that lost its parent link also ends with the session. Docker CLI processes do not need it.
  - Restart recovery uses the persisted identity per platform: a match is terminated, a mismatch means the PID was reused and nothing is signalled.
- **Executable resolution:** Claude Code and `factory` resolve through the platform's lookup (`where.exe` / `PATH`); on Windows fall back to the package's real `bin\claude.exe` beside the npm shim; an explicit absolute path remains supported. The extension resolves the Windows `factory` shim to `dist\cli\main.js` and runs it with Node (existing `.js` branch).
- **Environment:** compare variable names case-insensitively on Windows; add the Windows variables from finding 3 and the macOS equivalents the Claude CLI needs (verified on a Mac if available).
- **Credentials:** project service credential references keep the existing structure (`mechanism`, `reference`, `configKey`) and resolve through the host's mechanism: `environment` everywhere (the only Windows mechanism for now; no Credential Manager module or dependency), `secret-tool` on Linux (existing), `keychain` on macOS (`security find-generic-password -w`, reference `service=<name>` or `account=<name>`). Worker Claude authentication uses the existing `CLAUDE_CODE_OAUTH_TOKEN` environment mechanism; the value is obtained from the owner when needed and is never reported or written to the repository. Claude Code authentication (provider login or token) and project service credentials stay separate responsibilities; neither is persisted or printed.
- **Real acceptance (Windows):** a real Claude Code host session (Planning and Coordinator profiles) starts and makes a real Task MCP call; logs and result are observed; a redirected read-only conversation continues; operator interruption and deadline terminate the real process tree including a grandchild; recovery after a runtime restart works.
- **Tests:** the three existing process tests run on every platform they apply to; add one grandchild check to the deadline test. A test that cannot run on a platform is reported SKIP, never PASS. No other edge-case tests.

### PLT-02 — Docker Worker Execution (depends on PLT-01)
- **Targets:** Linux Docker Engine, Windows Docker Desktop and macOS Docker Desktop, each judged by the capability checks in section 3: daemon reachable, Linux containers, worker image present, workspace mount usable, container-to-host MCP route working.
- Replace the OS and daemon-name rejections, the fixed network mode and the fixed MCP URL as described in section 3. `src/engine/server.ts` supplies the MCP URL per selected route.
- Keep the Windows `host.docker.internal` result (finding 6). The same route on macOS Docker Desktop is expected but is **not** reported as verified until run on a Mac.
- **Spike first:** bind-mount of a Windows repository (path form, Git "dubious ownership" inside the container, file ownership without `--user`) and, on a Mac, the equivalent shared-path behavior. If needed, resolve with a single `safe.directory` environment setting. Repositories and the data home must be under paths Docker Desktop shares by default (for example `C:\Users`, `/Users`).
- **Known difference:** with the bridge route a worker reaches services on the host's `localhost` only as `host.docker.internal`. The worker context therefore names such endpoints with that host; the host-network route keeps the configured address. Addresses written in project code or configuration are not changed.
- The dynamic worker container lifecycle (fresh container per attempt, ownership labels, cleanup, reconcile) is unchanged.
- **Real acceptance (Windows Docker Desktop):** `factory-worker:0.3.0` runs Claude Code in a real container; the container makes a real Task MCP call to the host; a real source change is made in the test project (`factory-test-project`); after an interruption and a runtime restart there are no orphaned containers and no lost source changes; capacity and active slot counts are correct.
- **Tests:** one focused check of the route and user-argument selection; the rest is the real Docker run.

### PLT-03 — Full Acceptance (depends on PLT-01 and PLT-02)
- Windows 11 + Docker Desktop: real end-to-end acceptance for T05–T15 through the VS Code Extension.
  - **Scenario A (Task Plan):** import and planning session; task field, agent profile, model, system prompt and skill edits; scope approval and start; parallel independent tasks; a support agent inside a task; independent review, acceptance and Git commit; task, subtask and workflow durations.
  - **Scenario B (Work Request):** create the request; investigation; findings and proposal; redirection; explicit approval; code change, verification, independent review and Git delivery. Verify no unapproved source change during investigation.
  - **Operational checks:** human-decision wait and continuation; real agent logs and failure reasons; targeted retry; pause/resume; runtime restart and recovery; worker capacity and active slots; separation of elapsed time, agent time, parallelism and human wait.
- Linux: keep the earlier valid evidence; re-run only affected checks if shared code changed.
- macOS: if a test machine exists, run targeted checks (process lifecycle with `ps` identity, Keychain lookup, Docker Desktop route and mount). If none exists, the macOS implementation gets a logical review and its real-environment verification is recorded NOT RUN.
- Keep earlier valid evidence (T01–T04, 41 engine checks, packaging). If code changes, run affected tests first, then one final full regression. No extra regression or edge-case tests.
- If no real external service or CI provider exists, T08 stays BLOCKED with the missing evidence recorded.
- Documentation: update `Operations.md`, `worker/README.md` and `ImplementationStatus.md` to separate targeted from verified platforms. Record ACCEPTED, FAILED or BLOCKED per task.

## 5. Review findings included

1. **SKIP reporting:** the two process tests that do not run on Windows are reported SKIP, not PASS (first PLT-01 step); once PLT-01 lands they run and the skip condition is removed.
2. **Incorrect statements:** remove "Docker worker execution verified on Linux only" and the "no Linux blockers" claim from `ImplementationStatus.md` (PLT-03; finding 10). Docker worker execution is claimed only with real-run evidence.
3. **Git test helper:** the `-c safe.bareRepository=all` fix applies only to the test fixture and is not evidence of Engine Git delivery. `ImplementationStatus.md` T07 states this separately; real Engine Git delivery (reviewer-approved explicit-path commit, push where configured) is verified in PLT-03 on the test project.

## 6. Decisions in effect

1. **Worker Claude authentication:** the existing `CLAUDE_CODE_OAUTH_TOKEN` environment mechanism. The owner supplies the token when PLT-02 needs it (a user environment variable, then a runtime restart). Not needed for PLT-01: host sessions use the existing `claude auth` login.
2. **Windows project credentials:** the `environment` reference mechanism only. No Credential Manager module or dependency.
3. **Remote Docker daemons:** out of scope.