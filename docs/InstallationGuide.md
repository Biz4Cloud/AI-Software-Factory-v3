# Install Factory

AI Software Factory 0.3.0 · [Türkçe](InstallationGuide.tr.md)

This guide takes you from an empty computer to a first piece of work that Factory writes, reviews and commits to your repository. You need to be comfortable with a terminal; you do not need to know Factory.

![The VS Code extension calls the Factory runtime, which starts worker containers. Workers use Claude and edit your repository; the runtime commits the reviewed result.](images/install/parts.svg)

*You install the three blue parts. The runtime is the engine running in the background: it starts one container for each job, and commits the work to your repository after a second agent has reviewed it.*

## Sections

- [1. Check what you need](#requirements)
- [2. Install the engine](#engine)
- [3. Build the worker image](#worker)
- [4. Save the Claude token](#token)
- [5. Start Factory](#start)
- [6. Install the VS Code extension](#extension)
- [7. Connect your repository](#repository)
- [8. Choose the image and check](#execution)
- [9. Give it a first small job](#first-job)
- [If something goes wrong](#problems)
- [Update or remove Factory](#update)

<a id="requirements"></a>

## 1. Check what you need

Factory does not install any of these for you. Install what is missing first, then come back.

| Program | Why | Needed |
| --- | --- | --- |
| [Node.js](https://nodejs.org/en/download) | Runs the engine | Version 24 |
| [Git](https://git-scm.com/downloads) | Factory works on Git repositories | Any current version |
| [Docker](https://docs.docker.com/get-started/get-docker/) | Every agent works in its own container | Docker Desktop on Windows, Docker Engine on Linux; it must be running with Linux containers |
| [VS Code](https://code.visualstudio.com/download) | Shows Factory | A current version, with the `code` command |
| [Claude Code](https://code.claude.com/docs/en/setup) | The agent itself | Installed and logged in, with a Claude subscription |

No ready-made package is published, so this guide installs from the source on GitHub.

Check everything at once:

```powershell
node --version
git --version
code --version
claude auth status
docker version --format '{{.Server.Os}} {{.Server.Version}}'
```

Node must print `v24`, Claude must say that you are logged in, and Docker must print `linux` with a version.

### Windows: allow local scripts

A new Windows blocks every PowerShell script, including npm. Allow scripts that are on your own computer, once:

```powershell
Set-ExecutionPolicy -Scope CurrentUser RemoteSigned
```

> [!IMPORTANT]
> **Tested on Windows 11.** The Linux commands in this guide follow the same design, but the whole path has not been tried on a Linux desktop. macOS has not been tried at all.

<a id="engine"></a>

## 2. Install the engine

The engine is the `factory` command. This guide keeps everything in `C:\Factory`; another folder works as well, if you change it in every command.

```powershell
mkdir C:\Factory
cd C:\Factory
git clone https://github.com/Biz4Cloud/AI-Software-Factory-v3.git source
cd source
npm ci
npm run build
npm pack
npm install --global .\ai-software-factory-0.3.0.tgz
factory version
```

The last line should be:

```text
{"version":"0.3.0"}
```

<details>
<summary>On Linux</summary>

```sh
mkdir -p ~/factory && cd ~/factory
git clone https://github.com/Biz4Cloud/AI-Software-Factory-v3.git source
cd source
npm ci
npm run build
npm pack
npm install --global ./ai-software-factory-0.3.0.tgz
factory version
```

If the global install asks for administrator rights, give npm a folder of your own instead of using `sudo`: `npm config set prefix ~/.local`.

</details>

<a id="worker"></a>

## 3. Build the worker image

Each agent works inside a fresh container made from this image. It holds Node.js, Git and the same Claude Code version you have. Run this in the `source` folder:

```powershell
$claudeVersion = (claude --version).Split(' ')[0]
docker build -f worker/Dockerfile `
  --build-arg BASE_IMAGE=node:24-bookworm-slim `
  --build-arg CLAUDE_CODE_VERSION=$claudeVersion `
  -t factory-worker:0.3.0 worker
```

<details>
<summary>On Linux</summary>

```sh
docker build -f worker/Dockerfile \
  --build-arg BASE_IMAGE=node:24-bookworm-slim \
  --build-arg CLAUDE_CODE_VERSION="$(claude --version | cut -d' ' -f1)" \
  -t factory-worker:0.3.0 worker
```

</details>

### Add the tools your project needs

This step is optional. The image you just built contains only Node.js, Git and Claude Code. If that is enough for your project, or you already have an image with your tools, go to step 4.

If your project uses anything else (for example Python or .NET), add it to the image, not to your computer: agents can only run what is in the image. Make your own image on top of `factory-worker:0.3.0`, give it another name, and use that name in step 8. An example for Python:

```dockerfile
FROM factory-worker:0.3.0
RUN apt-get update && apt-get install -y --no-install-recommends python3 && rm -rf /var/lib/apt/lists/*
```

Never put a password or token in the image.

<a id="token"></a>

## 4. Save the Claude token

Containers cannot use the Claude login of your computer, so they get a token of their own. Create one; your browser opens and the token appears in the terminal:

```powershell
claude setup-token
```

Now give it to the start script of this repository. It asks for the token without showing it, and saves it encrypted so that only your Windows account can read it:

```powershell
.\scripts\start-factory.ps1 -SaveToken
```

Check that a container can really reach Claude with it. The answer should be `OK`:

```powershell
.\scripts\start-factory.ps1 -Check
```

> [!IMPORTANT]
> **Treat the token like a password.** Do not write it in a repository, a task or a request. After you change it, stop and start Factory: a running one keeps the old token.

<a id="start"></a>

## 5. Start Factory

```powershell
.\scripts\start-factory.ps1
```

The answer contains:

```text
{"state":"RUNNING","version":"0.3.0","dataHome":"C:\\Factory\\home", …}
```

Factory now runs in the background. You can close the terminal. After a restart of the computer, run the same command again.

`C:\Factory\home` is the **data home**: it holds the settings, history and logs of one project. Keep it outside your repositories, and use another data home for another project: `.\scripts\start-factory.ps1 -DataHome C:\Factory\home2`.

<details>
<summary>On Linux</summary>

Paste the token when the first line waits for it; it is not shown. Your own password manager can fill the variable as well.

```sh
read -rs CLAUDE_CODE_OAUTH_TOKEN
export CLAUDE_CODE_OAUTH_TOKEN
factory runtime start --data-home ~/factory/home
unset CLAUDE_CODE_OAUTH_TOKEN
```

</details>

<a id="extension"></a>

## 6. Install the VS Code extension

Still in the `source` folder:

```powershell
cd extensions\vscode
npx --yes @vscode/vsce package --out ai-software-factory-0.3.0.vsix
code --install-extension ai-software-factory-0.3.0.vsix
cd ..\..
```

On Linux, write the paths with `/`.

![VS Code extensions list with AI Software Factory 0.3.0 installed](images/install/extension-installed.png)

*The extension is in the list, and a factory icon appears in the bar on the left.*

### Tell it where the data home is

Open the VS Code settings (`Ctrl+,`), search for `factory.` and fill in **Data Home**. The other three fields can stay as they are.

![VS Code settings page showing the four Factory settings, with Data Home set to C:\Factory\home](images/install/extension-settings.png)

*Data Home must be the same folder you started Factory with.*

Click the factory icon. If Factory runs, you see this page:

![Factory Overview: Running, Claude Ready, Docker worker Not ready](images/install/overview-running.png)

*Claude is ready. The worker is not, because Factory does not know your image yet. You fix that in step 8.*

### If it says “The runtime is stopped”

First compare **Data home** on the page with the folder you started. If they differ, correct the **Data Home** setting above; Factory is running, but the extension looks elsewhere.

If they are the same, start it with `start-factory.ps1` from step 5, not with the **Start runtime** button. The button works too, but it does not know your saved token, so agents could not log in. **Stop runtime** is safe to use.

![Factory Overview saying that the runtime is stopped](images/install/overview-stopped.png)

*The page while Factory is stopped.*

<a id="repository"></a>

## 7. Connect your repository

Open **Settings**, then the **Project** tab, and choose **Add a repository**. Pick the top folder of a Git repository with at least one commit. The pictures use a small sample called `hello-app`.

![New repository form with name, folder, approved commit, branch and remote](images/install/repository-new.png)

*Factory fills in the form from the folder.*

- **Approved commit** is the version agents start from. The newest commit is filled in.
- **Remote** can stay empty. Commits then stay on your computer. A good choice for the first try. To push, enter `origin` or an address. The address may contain your user name (`https://name@github.com/…`), but never a password or token.
- **Push after each approved commit** is off. Turn it on later if you want Factory to push.

Press **Add repository**.

![The hello-app repository marked Ready for work](images/install/repository-ready.png)

*“Ready for work” means that the folder, branch and commit are all right.*

> [!IMPORTANT]
> **Do not edit the same repository by hand while agents work in it.** Commit or put aside your own changes first.

<a id="execution"></a>

## 8. Choose the image and check

On the **Execution** tab, write the name of your image in **Prepared worker image** and press **Save**.

![Execution tab with the worker image factory-worker:0.3.0 and a Save button](images/install/execution.png)

*Ten agents may work at the same time. On a small computer, start with 2 or 3.*

Go back to **Overview** and press **Check again**. Factory starts a short test container.

![Overview with Claude Ready and Docker worker Ready](images/install/overview-ready.png)

*Both lines say Ready. The installation is complete.*

<a id="first-job"></a>

## 9. Give it a first small job

This shows that all parts work together. It uses a little of your Claude plan.

Open **Work Requests**, describe something small, press **Create request**, then **Start request**.

![New request form with a title and a description](images/install/request-new.png)

*Say what you want, in your own words.*

An agent reads the code and proposes a solution. Nothing has changed yet. Read the proposal and the files it may change. If you want something else, write it under the conversation. If you agree, press **Authorize this solution** at the end of the proposal and confirm.

![A proposed solution with files, risks and limits next to the conversation](images/install/request-solution.png)

*The proposal is on the right. Only the listed files may be changed.*

One agent writes the change, and another one reviews it. You can follow both on **Overview**.

![Overview while an agent works on the task](images/install/overview-working.png)

*Factory at work.*

When the review passes, Factory makes the commit.

![Overview with the task under Delivered](images/install/overview-delivered.png)

*The task is delivered. Click it to see the details.*

![Task page with accepted criteria, changed files, review and commit](images/install/task-delivered.png)

*What was asked, what changed, the review and the commit.*

Look at the result in your repository:

```powershell
git log --stat -1
```

> [!TIP]
> **Done.** For larger work, import a task plan on the **Task Plan** page. [Operations](Operations.md) describes daily use.

<a id="problems"></a>

## If something goes wrong

These are the messages as Factory shows them. After each fix, press **Check again** on Overview.

### `Factory command unavailable or timed out: ENOENT`

VS Code cannot find the `factory` command. Close *all* VS Code windows and open it again, so that it sees the new `PATH`. If the message stays, write the full path of `C:\Factory\source\dist\cli\main.js` in the **Cli Path** setting.

![Factory page with the red message Factory command unavailable](images/install/error-command.png)

*The extension when it cannot find the command.*

### `… cannot be loaded because running scripts is disabled on this system`

Windows blocks scripts. See “Allow local scripts” in [step 1](#requirements).

### `Prepared worker image not available locally`

There is no image with the name you wrote. Compare it with the list from `docker images`, or build the image as in [step 3](#worker). Factory never downloads it.

![Overview with Docker worker Not ready: Prepared worker image not available locally](images/install/error-image.png)

*The reason is written next to “Docker worker”.*

### `Local Docker capability probe failed`

Docker is installed but does not answer. Start Docker Desktop and wait until it says that it is running.

### `Docker daemon does not run Linux containers`

In the menu of the Docker Desktop icon, choose **Switch to Linux containers**.

### `Worker containers cannot reach the Factory Task MCP endpoint`

A container could not connect back to Factory. A firewall or VPN is the usual cause: allow local connections from Docker, or try once with the VPN off.

### `Claude Code authentication status did not succeed`

Claude on your computer is not logged in. Run `claude auth login`.

### `Worker Claude Code reported unsuccessful result`

Open the log of that run on **Agents & Logs**. If it says “Not logged in”, Factory was started without the token, usually with the **Start runtime** button. Press **Stop runtime** and start it with `start-factory.ps1`. If the token itself has expired, save a new one as in [step 4](#token).

### `The runtime is RUNNING. Stop it first`

Factory already runs. That is fine, unless you changed the token: then press **Stop runtime** and start again.

### `This folder is not the top folder of a Git repository`

Choose the folder that contains `.git`, not a folder inside it.

### `This extension needs a newer Factory engine`

Engine and extension come from different versions. Install both again as in [Update](#update).

<a id="update"></a>

## Update or remove Factory

### Update

Let running work finish or pause it first. Your data home stays as it is. The file names contain the version, so change them if the version has changed.

```powershell
factory runtime stop --data-home C:\Factory\home
cd C:\Factory\source
git pull
npm ci
npm run build
npm pack
npm install --global .\ai-software-factory-0.3.0.tgz
cd extensions\vscode
npx --yes @vscode/vsce package --out ai-software-factory-0.3.0.vsix
code --install-extension ai-software-factory-0.3.0.vsix --force
cd ..\..
.\scripts\start-factory.ps1
```

Reload the VS Code window afterwards. If the `worker` folder has changed, or you want a newer Claude Code in the containers, build the image again as in [step 3](#worker).

### Remove

```powershell
factory runtime stop --data-home C:\Factory\home
code --uninstall-extension biz4cloud.ai-software-factory
npm uninstall --global ai-software-factory
docker image rm factory-worker:0.3.0
Remove-Item "$env:LOCALAPPDATA\ai-software-factory" -Recurse
```

Then delete `C:\Factory` yourself, if you want. It contains the data home with all history and logs, and any repository you put there. Repositories elsewhere are not touched.
