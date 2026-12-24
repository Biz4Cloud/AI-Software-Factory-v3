# Prepared Linux worker image contract

The owner supplies a local Linux Docker image containing a supported, authenticated-at-runtime Claude Code CLI and the required project toolchains. Factory does not pull images, create databases/services, or install host dependencies. Configure the image in project execution settings. The CLI must support print/stream-json, model selection, exact system prompt file, strict HTTP MCP configuration, settings sources and session resume. Image and actual CLI behavior must be verified in the prepared environment before release.

The image must contain Node.js: the capability check starts a one-off container from it to confirm that workers can reach the Factory Task MCP endpoint. Docker Engine on Linux, Docker Desktop on Windows and Docker Desktop on macOS are the targeted local daemons (see [Platform Support Plan](../docs/PlatformSupportPlan.md)); a remote daemon is not supported.

Every attempt uses a fresh named container, with Factory instance/attempt labels and the selected local image identity. No privileged container, Docker socket, host home or broad host mount. The container route to the engine's loopback Task MCP endpoint is chosen by a real check: host networking where it reaches the endpoint (Docker Engine on Linux), otherwise the default bridge with `host.docker.internal` (Docker Desktop). Locally prepared host services follow the same route; this is not an isolated network sandbox. On a native Linux engine the host's ordinary UID/GID owns source writes; Docker Desktop maps file ownership itself. Factory never performs a recursive chown. The host's global or system `core.autocrlf` becomes the container's global Git setting so both see the same working-copy status; a repository's own setting takes precedence.

Repository mapping is stable: each configured repository ID is mounted at `/workspace/<repository-id>`. Reference repositories and non-writing contexts are mounted read-only. Use separate temporary outputs when verifying a read-only source tree. Reusable package caches are under `/factory/cache` in the dedicated data home and are not cleared at worker removal. Provider session state under `/factory/state` is retained outside source control and reused only for a compatible explicit continuation.

The engine passes a short-lived Task MCP credential via a private read-only session configuration file, removed when the attempt settles. Claude provider credentials are supplied at launch through explicit environment variables (`ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN`, `CLAUDE_CODE_OAUTH_TOKEN` or configured credential references delivered by the environment integration); no credentials baked into the image or stored in project source. Other service credentials follow the same configured project-level environment contract.

Real Docker/Claude execution and container-to-host connectivity are required acceptance evidence. Where a capability is missing, it is visibly blocked with its reason; no simulated worker is substituted.

## Distribution and local build

The worker delivery consists of this README and `worker/Dockerfile`, included
in the engine npm tarball. No prebuilt image, image archive, registry
publication or Docker Compose file is required. Build locally once for the
prepared project; the engine creates and removes worker containers on demand.

From the repository root (or the extracted npm package's `package/` directory),
on the owner-prepared host with a local Docker daemon:

```sh
docker build -f worker/Dockerfile --build-arg BASE_IMAGE=node:24-bookworm-slim \
  --build-arg CLAUDE_CODE_VERSION="$APPROVED_CLAUDE_VERSION" \
  -t factory-worker:0.3.0 worker
```

Set `APPROVED_CLAUDE_VERSION` to an exact compatible CLI version before building.
For reproducibility, set `BASE_IMAGE` to the approved base-image digest. Extend
the image with only the project-required SDKs and tooling; Factory does not
install those. Do not add credentials. Configure `execution.workerImage` as
`factory-worker:0.3.0` in Factory Settings (or use your project-specific
built image tag), then check the host and worker capabilities before starting
work. The reference recipe was built and run on Windows 11 with Docker Desktop (Claude Code 2.1.346); it has not been built on Linux or macOS.
