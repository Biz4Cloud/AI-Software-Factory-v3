# Contributing

Thank you for helping. Bug reports, tests on other systems, documentation and code are all welcome.

## Before you start

- **Small fix:** open a pull request directly.
- **New feature or a change in behavior:** open an issue first, so that nobody spends time on something that does not fit. The [Manifesto](docs/Manifesto.md) says what Factory is for and what it leaves out.
- **Security problem:** do not open an issue. See [SECURITY](SECURITY.md).

## Set up

You need Node.js 24 and Git.

```sh
git clone https://github.com/<your-name>/AI-Software-Factory-v3.git
cd AI-Software-Factory-v3
npm ci
npm test
```

The extension has its own tests and no dependencies to install:

```sh
cd extensions/vscode
npm run check
npm test
```

These tests need neither Claude nor Docker. To see your change in real use, follow the [installation guide](docs/InstallationGuide.md) from your own copy. A real run uses your own Claude subscription.

| Folder | Content |
| --- | --- |
| `src/` | The engine and the `factory` command, in TypeScript |
| `extensions/vscode/` | The VS Code extension, in plain JavaScript |
| `worker/` | The container image agents run in |
| `tests/` | Engine tests |
| `docs/` | Design and user documentation |

## Pull requests

1. Work on a branch of your own fork.
2. Keep one subject per pull request. Leave unrelated clean-up out.
3. Add or change a test when behavior changes.
4. Update the documentation when a user or operator would notice the change.
5. Fill in the template, and say honestly what you did not test.

Tests run on Windows and Linux for every pull request. Please do not add a dependency without discussing it first.

**Using AI tools is fine.** You are responsible for the result: read it, understand it, test it, and be ready to answer questions about it.

## Who merges

Only the owner, [@altugavci](https://github.com/altugavci), and the maintainers the owner has appointed merge into `main`. Every contribution comes in through a pull request, needs the approval of one of them, and must pass the tests. A maintainer may ask for changes or decline a contribution, and will give the reason.

People who contribute regularly and well can be invited as maintainers. The owner decides.

## Where help is wanted

| Task | What you need | Done when |
| --- | --- | --- |
| Follow the installation guide on a Linux desktop | Linux, Docker Engine, Claude | The first job is delivered, or each problem is reported as an issue |
| Try Factory on macOS for the first time | A Mac, Docker Desktop, Claude | The test results and the first problem you meet are reported |
| Run the tests on macOS | A Mac | Every failure is reported or fixed |
| Translate the installation guide | A language other than English and Turkish | A new `InstallationGuide.<language>.md` is linked from the others |
| Check the extension with a screen reader and by keyboard only | NVDA, JAWS, VoiceOver or Orca | Each obstacle is reported as an issue |
| Prepare worker images for other languages | Docker, and Python, .NET, Java or Go | An example Dockerfile and a short description are added |

## License

By contributing you agree that your work is published under the [MIT license](LICENSE), and you confirm that you have the right to contribute it.
