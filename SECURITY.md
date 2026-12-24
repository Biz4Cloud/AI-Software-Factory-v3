# Security

## Report a problem privately

Please do not describe a security problem in a public issue or pull request. Use [Report a vulnerability](https://github.com/Biz4Cloud/AI-Software-Factory-v3/security/advisories/new) on GitHub. Only you and the maintainers can read it.

Tell us what an attacker could do, the steps to repeat it, and the version or commit. Never include a real token or password.

We try to answer within a week. We agree with you on when to make the problem public, and name you in the notice if you wish.

## Supported version

Only the newest code on `main` receives security fixes.

## What to know when you use Factory

- Agents run code from your repository and write to it. Use Factory with repositories you trust, and read the change before you publish it.
- Worker containers separate tools and files from your computer, but they are **not** a network sandbox. They can use the internet and reach local services.
- The Claude token is given to worker containers. Do not put it in a repository, a task or a log you share.
- The engine listens only on your own computer. Do not expose its port to a network.
