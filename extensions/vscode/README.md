# AI Software Factory for VS Code

Local operator UI for a prepared single-project Factory engine. It uses the engine's structured CLI over a child process, not an independent database or scheduler.

## Install and first use

Follow the installation guide in the engine repository: `docs/InstallationGuide.html` (English) or `docs/InstallationGuide.tr.html` (Turkish). It covers the engine, the worker image, the Claude token, this extension and a first small job.

- `factory.dataHome` must name the same data home the runtime was started with.
- `factory.cliPath` only needs a value when `factory` is not on your `PATH`.
- Open **Factory** from the Activity Bar.

## Development use

1. Build the engine at the repository root (`npm run build`).
2. Open VS Code in extension development mode with `code --extensionDevelopmentPath=<absolute-path-to-extensions/vscode>` (run this from a machine with VS Code installed).
3. In VS Code settings set `factory.cliPath` to the absolute engine `dist/cli/main.js` entry point, or a directly executable Factory launcher. Set `factory.nodePath` to Node.js 24 if needed, and `factory.dataHome` to the prepared Factory data home.
4. Open **Factory** from the Activity Bar. Use the Overview to start the runtime, then Task Plan to import a Markdown proposal or structured JSON and work with its editable draft.

The extension needs an engine with the `overview.get` command. With an older engine it asks you to update the `factory` command.

No engine installation, credentials or external service provisioning are performed by this extension. Configure those in the prepared runtime outside the extension. Native VS Code/real engine journeys require a supported machine, a prepared project and working providers.

Source layout: `src/extension.cjs` is the host (refresh, navigation, commands), `src/views/` has one file per page, `src/ui/` has the shared theme, icons, wording and building blocks. `src/ui/page.js` runs in the page: it applies new content by changing only what differs, so mark repeated items with a stable `data-key`.

Local source checks: `npm run check` and `node --test tests/*.test.cjs` in this package. These do not start VS Code or a provider.
