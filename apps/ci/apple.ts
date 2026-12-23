import { readFileSync, mkdtempSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { archiveInfo } from "../../packages/ci/xcode.ts";
import { apple } from "../../packages/ci/apple.ts";
import { capacity } from "../../packages/ci/worker.ts";

process.umask(0o077);
function required(name: string) {
  const v = process.env[name];
  if (!v) throw Error();
  return v;
}
async function main() {
  const [cmd, a, b, confirm, ...extra] = process.argv.slice(2);
  if (
    extra.length ||
    !(
      (cmd === "status" && !a) ||
      (["upload", "distribute"].includes(cmd) &&
        a &&
        b &&
        confirm === "--confirm")
    )
  )
    throw Error();
  const path = resolve(required("ASC_KEY_PATH")),
    issuer = required("ASC_ISSUER_ID"),
    keyId = required("ASC_KEY_ID");
  const client = apple({
    issuer,
    keyId,
    pem: readFileSync(path),
    app: required("KIT_ASC_APP_ID"),
  });
  if (cmd === "status") {
    console.log(JSON.stringify(await client.status(), null, 2));
    return;
  }
  if (cmd === "distribute") {
    await client.distribute(a, b);
    console.log("Internal group assignment accepted.");
    return;
  }
  const team = required("APPLE_TEAM_ID"),
    archive = resolve(a);
  if (
    process.platform !== "darwin" ||
    !/^[A-Z0-9]{10}$/.test(team) ||
    !capacity(tmpdir()) ||
    !capacity(required("HOME"))
  )
    throw Error();
  const info = archiveInfo(archive);
  if (
    info.Team !== team ||
    info.CFBundleVersion !== b ||
    !info.SigningIdentity ||
    info.CFBundleIdentifier !== (await client.app()).bundle
  )
    throw Error();
  const out = mkdtempSync(join(tmpdir(), "kit-export-")),
    plist = join(out, "ExportOptions.plist");
  writeFileSync(
    plist,
    `<plist version="1.0"><dict><key>method</key><string>app-store-connect</string><key>destination</key><string>upload</string><key>signingStyle</key><string>automatic</string><key>teamID</key><string>${team}</string><key>manageAppVersionAndBuildNumber</key><false/></dict></plist>`,
  );
  const result = spawnSync(
    "/usr/bin/xcodebuild",
    [
      "-exportArchive",
      "-archivePath",
      archive,
      "-exportOptionsPlist",
      plist,
      "-exportPath",
      out,
      "-allowProvisioningUpdates",
      "-authenticationKeyPath",
      path,
      "-authenticationKeyID",
      keyId,
      "-authenticationKeyIssuerID",
      issuer,
    ],
    { stdio: "ignore", timeout: 1800000 },
  );
  if (result.status !== 0) throw Error();
  console.log("Upload accepted by Xcode. Check Apple processing with status.");
}
main().catch((e) => {
  console.error(
    /^Apple HTTP \d+$/.test(e.message)
      ? e.message
      : "Apple operation failed. Check credentials, app, archive or group. Use status before retrying any write.",
  );
  process.exitCode = 1;
});
