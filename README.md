# AI Software Factory

Give Factory a problem or a task plan. AI agents write the code in containers on your own computer, a second agent reviews every change, and the result arrives as a commit in your Git repository. You approve the work and follow it in VS Code.

![Factory in VS Code while an agent works on a task](docs/images/install/overview-working.png)

> [!NOTE]
> Factory 0.3.0 is an early version. It has been used for real work only on Windows 11. Linux is partly tested and macOS has not been tried.

## Looking for contributors

Factory is young, and there is plenty of room to shape it. We are looking for people to:

- [run the tests on macOS](https://github.com/Biz4Cloud/AI-Software-Factory-v3/issues/1) or [try Factory there](https://github.com/Biz4Cloud/AI-Software-Factory-v3/issues/3)
- [follow the installation guide on a Linux desktop](https://github.com/Biz4Cloud/AI-Software-Factory-v3/issues/2)
- [translate the installation guide](https://github.com/Biz4Cloud/AI-Software-Factory-v3/issues/4)
- [test the extension with a keyboard and a screen reader](https://github.com/Biz4Cloud/AI-Software-Factory-v3/issues/5)
- [build example worker images for Python, .NET, Java and Go](https://github.com/Biz4Cloud/AI-Software-Factory-v3/issues/6)

You can build the project and run its tests without a Claude subscription. Start with [CONTRIBUTING](CONTRIBUTING.md), or [open an issue](https://github.com/Biz4Cloud/AI-Software-Factory-v3/issues/new/choose) with your own idea.

## What it does

- **Work requests:** describe a problem. An agent investigates it and proposes a solution. Code changes only after you authorize it.
- **Task plans:** import a larger plan. Factory runs independent tasks at the same time and waits where one depends on another.
- **Independent review:** an agent that did not write the change checks it before it is committed.
- **Local:** the engine, its history and your code stay on your computer. The agents use Claude, so what they read and write is sent to Anthropic's service under your own account.

You need Node.js 24, Git, Docker, VS Code and Claude Code with a Claude subscription.

## Install

Follow the installation guide, with screenshots: [English](docs/InstallationGuide.md) or [Turkish](docs/InstallationGuide.tr.md).

## Contribute

Building and testing need only Node.js 24 and Git. No Claude subscription and no Docker:

```sh
npm ci
npm test
```

[CONTRIBUTING](CONTRIBUTING.md) explains the rest. Please report security problems [privately](SECURITY.md).

## Documentation

| Document | Read it to learn |
| --- | --- |
| [Operations](docs/Operations.md) | How to configure and use Factory every day |
| [Implementation status](docs/ImplementationStatus.md) | What has really been tested, and known limitations |
| [Manifesto](docs/Manifesto.md) | What the project is for and what it leaves out |
| [Architecture](docs/Architecture.md) | The parts and the technology choices |
| [Task model](docs/TaskModel.md) | How work is approved, divided, reviewed and accepted |
| [Execution model](docs/ExecutionModel.md) | How agents run, stop and recover |
| [Operator experience](docs/OperatorExperience.md) | The VS Code screens, CLI and reports |
| [Platform support plan](docs/PlatformSupportPlan.md) | Linux, Windows and macOS work |
| [Task plan](docs/TaskPlan.md) | The deliverables of 0.3.0 |

## License

[MIT](LICENSE). Factory is an independent project and is not affiliated with Anthropic.
