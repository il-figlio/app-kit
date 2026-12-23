# Contributing to App Kit

Start with the [local demo](README.md). Use Node.js 24.12+, npm, Git and Google Chrome. Work on a branch and keep each change focused on one behavior. Use fictional accounts and disposable repositories. Never include local databases, logs, credentials or real customer screenshots.

```sh
npm ci
npm run build
npm test
node --test tests/browser.mjs
```

The last command needs the built files and Chrome. These checks do not require a GitHub App, a signing identity, a VM or an AI provider. Report skipped checks and their prerequisites. Do not run a contributor's code on a credentialed worker.

For access changes, test both the permitted operation and its denial in a different workspace. For a worker change, cover failure and retry as well as success. For console changes, describe how to reach the changed state and include a synthetic screenshot. Keep the demos usable without external accounts.

In the pull request, explain the user-visible change, verification and any new permissions or dependencies. Include the origin and license of reused material and update [third-party notices](THIRD_PARTY_NOTICES.md). Submit only material you have the right to contribute under the [MIT License](LICENSE). Report vulnerabilities [privately](SECURITY.md).
