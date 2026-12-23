# Source release checklist

Release source only. Do not change a development repository's visibility to export a snapshot.

1. Pick a reviewed revision. Record the owner, intended audience and scope. Confirm redistribution rights for every source, visual asset and fixture. Review `LICENSE`, `NOTICE` and `THIRD_PARTY_NOTICES.md` against the lockfile. Enable private vulnerability reporting on the destination before launch.
2. Inspect `git ls-tree -r HEAD` and review every addition. Reject unexpected links, submodules, credentials, operational identities, private links, tracking data, local paths, logs, databases, build output and vendored dependencies. Scan the actual archive as well as the working tree. Ignore rules do not remove tracked files.
3. Export the reviewed tree without commit history. Run these commands from a clean checkout with an unused output path. With Git supporting `--mtime`, a fixed timestamp makes repeat exports comparable.

   ```sh
   version=$(node -p 'require("./package.json").version')
   archive="app-kit-$version.tar"
   git archive --format=tar --mtime=2026-01-01T00:00:00Z --prefix=app-kit/ 'HEAD^{tree}' > "../$archive" &&
     (cd .. && shasum -a 256 "$archive" > SHA256SUMS && tar -tf "$archive")
   ```

4. Extract into an empty directory outside the checkout. Run the [contributor checks](CONTRIBUTING.md), `npm audit` and `npm start` there. Verify loopback startup without integrations and test an invitation and revocation. Record versions, failures, skips and the archive digest privately. Never repack the tested directory: it now contains dependencies and local state.
5. Obtain explicit approval for the exact digest and destination. For a first public import, initialize a fresh repository from the untouched archive. For later releases, review the diff against the public branch. Never push private history.
6. Attach the reviewed tar and `SHA256SUMS` together. The digest applies only to the attached tar, not GitHub's automatic source archives. Download both attachments into an empty directory on a clean client, compare the digest with the approved value and run `shasum -a 256 -c SHA256SUMS`. If a secret escapes, revoke it first, withdraw the affected artifact and issue a corrected version.
