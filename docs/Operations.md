# Factory 0.3.0 — local operation

## Prepare the project and host

Use an ordinary-user Linux host, Node.js 24.x, Git, a working local Linux
Docker daemon with host networking, and the Claude Code CLI authenticated for
the runtime user. A locally prepared worker image must contain Claude Code
and the tools required by the project. See [worker image](../worker/README.md).
The current implementation has not been verified with Docker Desktop,
rootless Docker, Windows or a live Claude provider.

Prepare the project repositories, baseline documentation, development/test
services and credentials yourself. Factory does not install services, perform
technology PoCs, modify host infrastructure or migrate older Factory data.
One data home serves one project, which can contain multiple writable
repositories and read-only references. Keep the data home outside every
repository. No human developer edits the same project during active work.

## Package and install

Distribution requires the engine npm tarball (including the worker Dockerfile
and build instructions) and the VSIX where available. The worker image is
built locally on the prepared host; a prebuilt worker image or Compose stack
is not a distribution requirement.

From the Factory source root:

```sh
npm ci
npm run build
npm pack
npm install --global ./ai-software-factory-0.3.0.tgz
factory version
```

A locally installed VS Code and compatible VS Code Extension Manager (vsce)
are required to package and install the optional UI. From `extensions/vscode`:

```sh
vsce package --out ai-software-factory-0.3.0.vsix
code --install-extension ai-software-factory-0.3.0.vsix
```

Alternatively, use the extension development host; see
[extension README](../extensions/vscode/README.md). Install tooling only on
the prepared host. The engine and extension communicate through the structured
CLI; they must point to the same data home.

## Build the worker image locally

Follow [worker image build instructions](../worker/README.md), using the
Dockerfile shipped in the engine package or source repository. Set the
approved Claude Code version, build the image, add any project-specific
toolchains before use, and configure its image tag under Settings → Execution.
The engine uses that local image to launch containers on demand; do not
start permanent worker containers or a Compose stack.

## Configure and verify

1. Set VS Code `factory.cliPath` to the installed executable (or absolute
   `dist/cli/main.js`), `factory.nodePath` if needed, and
   `factory.dataHome` to an absolute path outside the project sources.
2. Open Factory → Overview and start the runtime. Settings lets you configure
   the project name, repository IDs/paths/baselines, services, credentials,
   execution environment/image/capacity, documentation/communication languages,
   and agent profiles. Select a template and edit model, system prompt and
   skills as needed. Capacity defaults to 10 worker slots.
3. Use the project/service/provider checks in Overview and Settings. Resolve
   actual blockers before running work. For credentials, configure references
   and consumer environment variable names only. Use an existing host
   environment variable or Linux Secret Service (`secret-tool`, reference
   format `attribute=value`); never put values into the repository or plan.
   Host Claude authentication and worker provider environment must be available
   to the runtime user. Restart the runtime after changing inherited environment
   variables. Connectivity checks do not test third-party service internals.

CLI equivalents (provide your own absolute data home):

```sh
factory runtime start --data-home "$FACTORY_HOME"
factory project configure --json-file prepared-project.json --data-home "$FACTORY_HOME"
factory project validate --data-home "$FACTORY_HOME"
factory session probe --data-home "$FACTORY_HOME"
factory session workerProbe --data-home "$FACTORY_HOME"
factory runtime status --data-home "$FACTORY_HOME"
```

The configuration JSON uses `name`, `repositories` (id, absolute path,
kind, baseline, git policy), `services` (id, name, environment, endpoint,
credential references), and `execution` (environment and workerImage);
language, policies and profiles can be edited separately. Inspect current
configuration with `factory project get --data-home "$FACTORY_HOME"`.

## Run work

- **Task Plan:** import structured task definitions or a Markdown source.
  For unstructured source, prepare a draft with the Planning profile and apply
  its proposal. Edit task fields, dependencies and agents. Approve the selected
  scope, then explicitly start it. Inspect actual submissions, checks, review
  and Git delivery. Approval is not the same as starting execution.
- **Work Request:** enter the problem, investigate, discuss findings and
  redirect if necessary. Approve a concrete solution only when satisfied.
  A known correction may be authorized directly; a findings-only request may
  close without code changes. Investigation is not authority to modify code.
- **Decisions / Agents & Logs:** inspect outstanding decisions, scheduler
  reasons, progress/issues and attempt output. Retry or interrupt a targeted
  attempt when appropriate. Partial changes are preserved.
- **Reports:** select a workflow, phase, task or subtask and optionally a
  measurement window. Compare real recorded scopes; elapsed wall time is not
  summed agent effort. Owner-only wait is a conservative evidenced deduction.
  Missing historical measurements are not estimates. Export structured JSON.

Pause work before making material settings changes and settle affected
attempts before revalidating scope. Stop the runtime using Overview or
`factory runtime stop --data-home "$FACTORY_HOME"`. Do not delete data home
or worker caches to recover ordinary failures.

For automation, use `factory command <operation> --json-file <payload.json>`
with the same data home. The CLI returns structured JSON and nonzero exit
status on command errors.

## Verification status

See [ImplementationStatus.md](ImplementationStatus.md) for actual current
evidence and remaining blocked prerequisites. Neither package creation nor
passing local tests establishes live provider or native VS Code acceptance.
