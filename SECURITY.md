# Security policy

Use **Security → Report a vulnerability** on the project's GitHub repository. Include the affected revision, prerequisites, impact and a minimal reproduction using invented data. Do not post sensitive details in an issue, pull request or public log. If the private form is unavailable, request a private channel without describing the issue. Revoke exposed credentials immediately.

The current development branch is the only supported line. There is no production authentication service or promise of backports.

## Trust boundaries

- Keep the demo on a trusted machine. The admin key opens both sample workspaces. An invite proves possession of a code, not mailbox ownership. Browser storage, cookies and `.data/` are private state. Do not proxy the demo, use real member data or rely on hidden navigation for authorization.
- Use a dedicated worker account, one trusted repository per queue and reviewed revisions. Do not run fork submissions. Docker access can grant host privileges. Native Xcode builds can run scripts with the account's keychain and network access. Keep signing separate from untrusted work.
- Keep GitHub, Apple, evidence and optional AI credentials outside the checkout. Scope each to the process that needs it. Keep logs, archives, queue data and reports private. The optional diagnosis command sends failure metadata to an external provider and can incur charges.
- A signed report can describe a failure. Verify the signing key independently and check the repository, revision, profile and result. Review the intended audience before every [Apple write](apps/ci/README.md#app-store-connect-and-testflight).
