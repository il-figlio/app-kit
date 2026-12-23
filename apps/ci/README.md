# Self-hosted CI

Run one worker per local SQLite queue, one trusted repository and check profile per queue. The CLI needs Node 24.12+ and Git, not an npm install. It does not need GitHub, Docker or an AI provider for syntax checks. Use a dedicated unprivileged OS account and a private local state directory outside the checkout. Do not use network filesystems, untrusted local Git configurations, fork builds or this demo console as a production control plane.

## Build on a trusted Mac

Run directly on macOS with Xcode selected, not in the Docker installer. Xcode runs project scripts with the user's filesystem, network and keychain access. Use a dedicated account and reviewed local commits only. Never connect this executor to incoming pull requests. Native profiles reject GitHub queues and Docker images.

**Keep evidence keys off the native worker.** Never run `keygen` in a native `KIT_CI_HOME`. A project script can read `evidence.key` and forge reports. Another directory under the same account does not isolate the key. If you need independent evidence, verify the build inputs and results separately, then sign from a different account or host that the worker cannot access. The built-in local signer does not provide that separation. If a key was exposed to a build, retire it and recheck any reports you relied on.

```sh
export KIT_CI_REPO=notes KIT_CI_CHECKOUT="$HOME/projects/notes"
export KIT_CI_HOME="$HOME/.local/state/app-kit-ci/notes-simulator"
export KIT_XCODE_PROJECT=Notes.xcodeproj KIT_XCODE_SCHEME=Notes
export KIT_XCODE_ACTION=simulator
node apps/ci/service.ts enqueue
node apps/ci/service.ts once
node apps/ci/service.ts history
```

Use a committed project or workspace with a shared scheme. Each job materializes the queued local `main` revision with a private Git index. Generated projects, untracked dependencies, submodules and custom bootstrap steps are not provisioned. `simulator` compiles for generic iOS Simulator without booting one. `macos` builds a Mac app. `archive` creates a Release iOS archive. These are builds, not XCTest runs. Use a separate home for each profile. Each reuses `DerivedData` and retains private `jobs/ID/xcode.log` and, for archives, `jobs/ID/App.xcarchive`. Logs can contain project output; keep secrets out of scripts. Use one foreground worker per queue. Xcode has a 30-minute timeout and a 35-minute job lease. Inspect orphaned processes after a crash before restarting.

Signing is off by default. For a separate signing queue set `KIT_XCODE_ACTION=archive` and `KIT_XCODE_TEAM` to the ten-character team ID. Configure signing in the project and provision local certificates and profiles first. The executor checks archive metadata but never uploads. A successful unsigned build cannot be distributed.

## App Store Connect and TestFlight

Use a separate trusted release process with a team API key. Provide `ASC_ISSUER_ID`, `ASC_KEY_ID`, `ASC_KEY_PATH` (private .p8 file outside the checkout) and numeric `KIT_ASC_APP_ID`. Keep these out of the browser and build environment. `node apps/ci/apple.ts status` reads the app, latest 50 iOS builds and up to 50 beta groups. Use Apple's resource IDs, not names or build numbers, for group assignment.

The following are real writes. Review the archive and obtain approval before each one:

1. `node apps/ci/apple.ts upload ARCHIVE_PATH EXPECTED_BUILD_NUMBER --confirm` also needs `APPLE_TEAM_ID` on macOS. It checks the team, signing metadata, build number and bundle against the chosen app. Xcode exports with automatic provisioning and uploads without renumbering. This can change signing assets. Check existing automatic distribution groups before uploading.
2. Run `status` again after processing. Resolve any compliance or eligibility blockers in App Store Connect. `node apps/ci/apple.ts distribute BUILD_ID GROUP_ID --confirm` assigns a valid, unexpired iOS build to a manual internal group on the same app. This may notify testers. It does not submit for review. Verify availability in TestFlight before announcing it.

No automatic retries. After a timeout check App Store Connect directly before repeating a write. The Releases prototype is independent and uses only sample data.

## Install an isolated runner

Run from a reviewed App Kit checkout as a regular user. Installation needs network access. It starts no polling service, registers no GitHub runner and needs no tokens.

```sh
bash apps/ci/install.sh
runner="$HOME/.local/share/app-kit-runner/runner"
"$runner" doctor
"$runner" enqueue notes "$HOME/projects/notes"
"$runner" once notes
"$runner" history notes
```

On Apple Silicon, allow 15 GiB free and install Git first. The installer verifies Lima and Node downloads, starts a Debian 13 VM with 2 CPUs, 4 GiB RAM and a 22 GiB virtual disk, and installs Docker inside the guest. No host sudo, shared folders or SSH agent forwarding. Use `"$runner" stop`, `start` and `status` to manage the VM. Stopping preserves the queues.

On dedicated Linux, provide Bash, Git, GNU tar, flock, Node 24.12+ and access to a local Docker daemon with cgroup v2. Docker access can confer root privileges. The installer does not configure the Linux host. Both paths use a digest-pinned Node image and test the actual container limits before reporting success.

Choose a short, new absolute `KIT_RUNNER_HOME` outside the source tree to override the default. Stop workers before rerunning the installer with the same path. It refreshes the scripts and rechecks isolation without resetting state. If setup fails, fix the reported issue and rerun. Only remove a stale `.installing` lock after confirming the installer has exited.

Use a unique name per trusted checkout. `enqueue` copies the local `main` commit and its tree, including tracked secrets if present, without fetching parents, untracked files or working edits. The runner retains Git objects and queue history under `repos/` and `state/` in the installation directory (on Mac, inside the guest under `~/runner`). Use `worker notes` for foreground polling, `cancel notes ID` or `retry notes ID` to manage attempts. The installed wrapper only accepts local jobs. For GitHub or signed reports use the separate CLI below.

## Run a local check

From the App Kit root, point the worker at an existing trusted Git repository with a local `main` branch. Use a different `KIT_CI_HOME` for each source or profile. The defaults use `.data/ci` and the `syntax` profile.

```sh
export KIT_CI_REPO=notes
export KIT_CI_CHECKOUT="$HOME/projects/notes"
export KIT_CI_HOME="$HOME/.local/state/app-kit-ci/notes"
node apps/ci/service.ts enqueue
node apps/ci/service.ts once
node apps/ci/service.ts history
```

`enqueue` pins the current local main commit. It does not fetch, change the working tree, include uncommitted files or start a job. An identical SHA returns its latest attempt. `once` processes the oldest queued job and exits nonzero on failure or resource hold. An idle worker exits zero; check history for the specific job outcome. Use `worker` instead for a supervised foreground polling loop. Local mode still needs an explicit enqueue for each revision.

`cancel ID` invalidates the result immediately; a running subprocess may continue until its time limit. Ctrl-C and SIGTERM stop the native build group and cancel its job. `retry ID` creates one new attempt only for failed or canceled work. A crashed worker's expired lease becomes a failed attempt at the next claim (five minutes for Node, 35 for Xcode). No silent, paid retries. History shows the latest 100 attempts; the database retains older rows. Monitor disk use and back up the SQLite database with its WAL using SQLite-aware tools. No automatic pruning.

The syntax worker reads regular `.js`, `.mjs` and `.cjs` blobs from Git, never imports them, and checks Node syntax only. `.js` may parse as either CommonJS or ESM. No matching files is a failure. Limits: 500 files, 2 MiB per file, 32 MiB per Git command output. It stops on the first error. This is not a build, dependency check, TypeScript check or release gate. Low disk space holds jobs; macOS also checks memory pressure and compression. Other systems need 1 GiB free RAM.

## Run isolated Node tests

Set `KIT_CI_IMAGE` before initializing a separate queue to a locally available, reviewed Linux image reference pinned by `@sha256:` and 64 lowercase hex digits. The image needs `/bin/sh`, tar and Node 24.12+. Use a dedicated Docker host with a local daemon and no credentials in the image. No image pulls, network, host mounts, forwarded environment or dependency installation. The worker packages the pinned checkout, including tracked files marked `export-ignore`. Submodules and snapshots over 32 MiB including tar overhead fail the job. Inside a 256 MiB tmpfs the worker runs `node --test` on `*.test.{js,mjs,cjs}` with one CPU, 1 GiB RAM, 96 processes and a two-minute timeout. Tests must be self-contained. No fallback to host execution. A container is not a VM; restrict inputs to reviewed, trusted code. If a worker is killed, inspect the Docker host for orphaned `app-kit-` containers before restarting.

## Connect GitHub only when ready

Use a GitHub App installed on the selected repository only. Grant metadata and contents read, checks write, and subscribe to push events. Protect `main`. Set `KIT_CI_REPO=owner/repository` with exact casing, `KIT_GITHUB_REPO_ID` and `KIT_GITHUB_INSTALLATION` to numeric IDs. Use the same profile and private state directory for the two processes. Pass secrets via a service manager, never on the command line or in the checkout.

1. Give the `webhook` process only `KIT_GITHUB_WEBHOOK_SECRET` in addition to the shared settings. Route HTTPS POST `/github` to `127.0.0.1:4180/github`, preserving the raw bytes and signature headers. Limit requests at the proxy. The receiver rejects bodies over 2 MiB, invalid signatures and wrong installations or repositories. Only non-deletion pushes to the non-fork repository's main branch enter the queue. Redeliver missed events manually.
2. Give the `worker` process `KIT_GITHUB_APP_ID` and `KIT_GITHUB_KEY_FILE` (protected RSA PEM path). It fetches the exact SHA into a reusable bare repository and sends a terminal check with a separate installation token. No queued or in-progress GitHub updates. Failed reports stay visible in history and become eligible again after one minute, including across restarts. Other reports continue meanwhile. Use one reporter: reconciliation checks the latest 100 check runs for this app and cannot guarantee exactly-once delivery during network failures. Never require the syntax check as the sole release gate.

## Review results without granting execution access

To inspect a trusted **test queue** in the local admin console, run `KIT_CI_TEAM=Studio KIT_CI_MONITOR="$KIT_CI_HOME/queue.sqlite" npm start` after `npm ci`. Open Monitoring → App Kit CI and refresh. The selected workspace gets a read-only view instead of simulated controls. Other workspaces keep the demo. Do not expose the demo server or attach sensitive production data. Keep worker credentials out of the console environment.

`diagnose ID` is an explicit, potentially billable OpenRouter call for a failed attempt. Set `KIT_CI_MODEL` and `OPENROUTER_API_KEY` only for that command. It sends the failure class, file count and exit code, never the code, filenames, logs or SHA. Treat the saved suggestion as untrusted text. It cannot change results. Subsequent requests reuse saved advice.

`keygen` creates local Ed25519 `evidence.key` and `evidence.pub` once. Protect the private key and pin the public key independently. `evidence ID` writes `job-ID.json` without overwriting existing files. `verify PATH` checks the signature against `evidence.pub` in the configured home. Inspect the signed payload's repository, revision, profile, attempt and outcome separately. Failed and canceled attempts also have valid signatures. Anyone controlling the database and key can issue reports; this is local provenance, not independent attestation or release authorization.
