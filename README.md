# ![App Kit](docs/images/social-preview.png)

App Kit is a TypeScript starter for teams that want to manage member access and run checks on their own hardware. Try the React console locally, use the SDK to add a module, or run the CI worker on its own. The demo needs no cloud account.

[Release notes](docs/releases/0.1.0.md) · [Console](#explore-the-console) · [Self-hosted CI](apps/ci/README.md) · [Releases](#app-kit-releases) · [SDK](#extend-the-console)

## Start locally

Install Node.js 24.12 or newer and npm, then run these commands from the source directory:

```sh
npm ci
npm start
```

Open <http://127.0.0.1:4178> and select `.data/admin.key` when prompted. Stop the server with Ctrl-C. Keep the demo on loopback, use synthetic accounts and never share the key. For a no-install preview, open `apps/admin/prototype.html` instead.

| Component | What works | Boundary |
| --- | --- | --- |
| `apps/server` and `apps/admin` | SQLite membership, one-use invitations, suspension and activity | Local demo identity only. No production login, email or subscriptions. |
| `packages/sdk` | Typed browser client, module registry and React controls | Modules run with the console's privileges. Only load trusted code. |
| `packages/ci` and `apps/ci` | Local queue, optional GitHub checks, Docker tests and native Xcode builds | Separate CLI. The dashboard simulates jobs unless connected to a read-only test queue. |
| `apps/releases` | Interactive delivery rehearsals | No live rollout. The separate Apple CLI can upload and distribute real builds. |

## Explore the console

![People in the Studio workspace, showing one admin and five members who accepted invitations](docs/images/people.png)

- Open `apps/admin/prototype.html` directly for the offline design demo. Identity Studio, Operations and Module Studio use simulated data. Reload to reset.
- Run the React console for People, Invites and Activity backed by SQLite. Metrics groups the latest 100 activity records into 15-minute intervals over three hours. Operations simulates request traces for active accounts in the loaded snapshot. No email, AI provider, telemetry or billing account is connected.
- Identity Studio saves pixel portraits and Module Studio saves navigation, density and avatar preferences in this browser per workspace and admin. Apply or save before leaving a studio. People and Module Studio always remain visible. Saves use Web Locks. If another tab saves first, reload the saved preferences and reapply your edits.

## Try two isolated browser profiles

After installation, the app builds and runs offline. Do not expose the port through a proxy or tunnel.

1. Choose Studio and select the generated `.data/admin.key` in the file picker. This file grants local admin access to both synthetic workspaces. Keep it private. Use Garden to test isolation.
2. In Invites, issue a code for `sam@example.test`. Copy it before closing. Issuing another code revokes the previous pending code for that address. Each code works once for seven days.
3. Open a separate private browser profile, choose Join with code and enter the same address and code. The member gets a 24-hour session. This demonstrates possession of the invitation, not verification of a real mailbox.
4. Refresh People as admin. Suspend the member, then select Check access as the member. Restoring membership does not reopen old sessions. Issue a fresh code to sign in again. Check Activity for the actor, subject and time.

Data survives restarts in `.data/kit.sqlite`. Never commit or distribute `.data`. Use only invented accounts on a trusted machine: loopback cookies do not isolate other services on the same host by port. The server refuses `NODE_ENV=production`. Replace the demo identity mechanism before hosting. The admin snapshot is for small workspaces and returns the latest 100 events.

## App Kit CI

After `npm ci`, run `npm run build:ci` and open `dist/ci.html` directly. The file bundles React, CSS and sample data. It needs no server or network. The admin console uses the same `@app-kit/ci` workspace module under Monitoring → App Kit CI. Module Studio can hide its navigation entry. The console retains CI state while switching modules. Signing out, reloading or choosing Reset demo discards changes.

1. In Repositories, add a sample local checkout or a GitHub App repository. Try denying access before approving. The first check joins the queue. Simulate a push for a new revision or choose Run workflow → Latest main commit to see the existing result.
2. In Runners, install a demo Ubuntu x64 worker. Test the low-disk gate, simulate a healthy host and register. The oldest pending job starts first. Open its link and finish it to advance the queue.
3. Retry #848 to recover from a worker disconnect. Download the passing JSON report and compare attempt costs in Usage.

The standalone HTML and default console are in-memory simulators. They never authorize a GitHub App, install a service or execute jobs. Use synthetic names only. Demo reports are unsigned. The sample price model is illustrative.

<details>
<summary>See the CI dashboard with simulated runs</summary>

![Workflow durations and queue times above a list of simulated runs, including failed run 848](docs/images/ci.png)

</details>

For **real checks**, [install an isolated runner](apps/ci/README.md#install-an-isolated-runner) with `bash apps/ci/install.sh` on Apple Silicon or a dedicated Linux Docker host. The separate CLI owns the SQLite queue, pinned Git checks, optional GitHub App, on-demand advice and signed reports. The local console can display a real queue read-only. No integration starts by default.

## App Kit Releases

Open Monitoring → Releases or `dist/releases.html` after `npm run build`. Simulate TestFlight distribution, a compatible Expo patch with staged rollout and rollback, or a remote setting with validation and restore. All three share an in-memory history. Nothing in this demo contacts Apple or a device.

![Releases demo showing a simulated Expo patch at 10 percent with pause and rollback controls](docs/images/releases.png)

For real operations use the separate [native Mac executor](apps/ci/README.md#build-on-a-trusted-mac) and [App Store Connect CLI](apps/ci/README.md#app-store-connect-and-testflight). Only explicitly confirmed commands can upload or distribute.

## Extend the console

`@app-kit/sdk` exports the typed, same-origin `client()` and `registry()`. Register a trusted component in `apps/admin/main.tsx` with a unique lowercase ID, group, label and render function. The shell resolves `#id` through the full registry. Navigation preferences affect visibility only. The server checks membership and role on every protected operation.

`@app-kit/sdk/ui` contains the React identity tile, inspector dialog and resource list. The SDK is workspace source, not a published npm package. The standalone HTML demo needs no SDK or build.

Run `npm test` for backend contracts and `npm run build` for type checking and the browser bundles. With Google Chrome installed, `npm run test:browser` exercises both offline demos and the console against a disposable loopback server.

## Contributing and distribution

App Kit uses the [MIT License](LICENSE). You can use, modify and distribute it in commercial and open-source projects. Keep the copyright and permission notice with copies or substantial portions of the software. Dependencies retain their own licenses. See [NOTICE](NOTICE) and [third-party notices](THIRD_PARTY_NOTICES.md).

Read the [contributor guide](CONTRIBUTING.md), [security policy](SECURITY.md) and [source release checklist](RELEASING.md). This is a source distribution. The npm workspaces stay private to prevent accidental publication.
