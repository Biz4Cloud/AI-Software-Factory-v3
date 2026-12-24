# AI Software Factory

AI Software Factory is a local-first system for turning prepared software projects into working, verified software through coordinated AI agents.

Target initial engine release: `0.3.0`.

The project begins with a clean implementation and has no legacy migration or backward-compatibility obligation. Development follows the approved implementation plan; release acceptance is tracked separately.

## Install

Follow the installation guide, with screenshots: [English](docs/InstallationGuide.html) or [Turkish](docs/InstallationGuide.tr.html). GitHub shows HTML files as source, so open the file in a browser from your local copy.

## Product definition

- [Manifesto](docs/Manifesto.md) — purpose, scope, responsibility boundaries and design principles.
- [Architecture](docs/Architecture.md) — approved component boundaries and technology choices.
- [Task Model](docs/TaskModel.md) — approved work, agent collaboration, lifecycle, dependency and acceptance rules.
- [Execution Model](docs/ExecutionModel.md) — approved runtime, session, collaborative execution, workspace and recovery rules.
- [Operator Experience](docs/OperatorExperience.md) — approved VS Code screens, wireframes, CLI and reports.
- [Task Plan](docs/TaskPlan.md) — approved autonomous v0.3.0 development deliverables and acceptance checks.
- [Platform Support Plan](docs/PlatformSupportPlan.md) — proposed tasks for Linux, Windows 11 and macOS host and Docker worker execution.

The task model, execution model, operator experience and implementation plan follow the approved architecture. The existing Factory repository is a technical reference, not an inherited implementation.

## Development

Use Node.js 24.x (tested with 24.24.0), npm and a prepared local environment.

```sh
npm ci
npm run build
npm test
node dist/cli/main.js runtime start --data-home /path/to/factory-data
node dist/cli/main.js runtime status --data-home /path/to/factory-data
node dist/cli/main.js runtime stop --data-home /path/to/factory-data
```

The data home must be outside project repositories. The engine package includes [the worker Dockerfile and local build instructions](worker/README.md); no prebuilt worker image or Compose stack is required.

See [Operations](docs/Operations.md) for packaging, setup and usage, and [Implementation status](docs/ImplementationStatus.md) for actual verification and limitations.
