import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, verify } from "node:crypto";
import { apple } from "../packages/ci/apple.ts";
import { buildArgs, xcodeConfig } from "../packages/ci/xcode.ts";

test("Xcode allows only explicit destinations and signs only opted-in archives", () => {
  const base = {
    KIT_XCODE_PROJECT: "ios/Notes.xcworkspace",
    KIT_XCODE_SCHEME: "Notes",
  };
  const args = (more: NodeJS.ProcessEnv = {}) =>
    buildArgs(xcodeConfig({ ...base, ...more }), "/build", "/out");
  assert(args().includes("generic/platform=iOS Simulator"));
  assert(args().includes("CODE_SIGNING_ALLOWED=NO"));
  assert(
    args({ KIT_XCODE_ACTION: "macos" }).includes("generic/platform=macOS"),
  );
  assert.throws(() => args({ KIT_XCODE_ACTION: "upload" }));
  assert.throws(() => args({ KIT_XCODE_PROJECT: "../Notes.xcodeproj" }));
  assert.throws(() => args({ KIT_XCODE_TEAM: "0123456789" }));
  const archive = args({
    KIT_XCODE_TEAM: "0123456789",
    KIT_XCODE_ACTION: "archive",
  });
  assert(archive.includes("DEVELOPMENT_TEAM=0123456789"));
  assert.deepEqual(archive.slice(-3), [
    "-archivePath",
    "/out/App.xcarchive",
    "archive",
  ]);
});

test("App Store Connect signs scoped reads and limits distribution to eligible internal builds", async () => {
  const { privateKey, publicKey } = generateKeyPairSync("ec", {
    namedCurve: "prime256v1",
  });
  const credentials = {
    issuer: "fixture",
    keyId: "K1",
    app: "123",
    pem: privateKey.export({ type: "pkcs8", format: "pem" }) as Buffer,
  };
  let writes = 0;
  const build = { expired: false, processingState: "VALID", version: "42" },
    group = { isInternalGroup: true, hasAccessToAllBuilds: false };
  const client = apple(credentials, async (input, init) => {
    const url = new URL(String(input));
    assert.equal(url.origin, "https://api.appstoreconnect.apple.com");
    assert.equal(init?.redirect, "error");
    const [head, payload, sig] = new Headers(init?.headers)
      .get("authorization")!
      .slice(7)
      .split(".");
    assert(
      verify(
        "sha256",
        Buffer.from(head + "." + payload),
        { key: publicKey, dsaEncoding: "ieee-p1363" },
        Buffer.from(sig, "base64url"),
      ),
    );
    const claims = JSON.parse(Buffer.from(payload, "base64url").toString());
    assert.equal(claims.aud, "appstoreconnect-v1");
    assert.equal(claims.exp - claims.iat, 600);
    if (init?.method === "POST") {
      writes++;
      assert.equal(url.pathname, "/v1/betaGroups/g1/relationships/builds");
      assert.deepEqual(JSON.parse(String(init.body)), {
        data: [{ type: "builds", id: "b1" }],
      });
      return new Response(null, { status: 204 });
    }
    if (url.pathname === "/v1/apps/123")
      return Response.json({
        data: { id: "123", attributes: { bundleId: "test.example.notes" } },
      });
    assert.equal(url.searchParams.get("filter[app]"), "123");
    if (url.pathname === "/v1/builds") {
      assert.equal(
        url.searchParams.get("filter[preReleaseVersion.platform]"),
        "IOS",
      );
      return Response.json({ data: [{ id: "b1", attributes: build }] });
    }
    assert.equal(url.pathname, "/v1/betaGroups");
    return Response.json({ data: [{ id: "g1", attributes: group }] });
  });
  assert.equal((await client.status()).builds[0].number, "42");
  await assert.rejects(client.distribute("other", "g1"));
  group.isInternalGroup = false;
  await assert.rejects(client.distribute("b1", "g1"));
  group.isInternalGroup = true;
  build.expired = true;
  await assert.rejects(client.distribute("b1", "g1"));
  build.expired = false;
  build.processingState = "PROCESSING";
  await assert.rejects(client.distribute("b1", "g1"));
  assert.equal(writes, 0);
  build.processingState = "VALID";
  await client.distribute("b1", "g1");
  assert.equal(writes, 1);
  await assert.rejects(
    apple(
      credentials,
      async () => new Response("private error", { status: 403 }),
    ).status(),
    /^Error: Apple HTTP 403$/,
  );
});
