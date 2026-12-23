import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Agent, request } from "node:http";
import { createApp } from "../apps/server/server.ts";
import { client, registry } from "@app-kit/sdk";

test("the server enforces tenant, role, lifetime and session boundaries", async (t) => {
  let clock = Date.now();
  const key = randomBytes(32).toString("hex");
  const server = createApp(":memory:", key, () => clock);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.close();
  });
  const address = server.address();
  assert(address && typeof address === "object");
  const base = `http://127.0.0.1:${address.port}`;
  function browser(origin = base) {
    let cookie = "";
    return client(async (path, init) => {
      const headers = new Headers(init?.headers);
      headers.set("origin", origin);
      headers.set("cookie", cookie);
      const res = await fetch(base + String(path), { ...init, headers });
      cookie = res.headers.get("set-cookie")?.split(";")[0] ?? cookie;
      return res;
    });
  }
  const admin = browser(),
    other = browser(),
    one = browser(),
    two = browser(),
    email = "sam@example.test";
  await assert.rejects(browser("https://example.test").demo("Studio", key), {
    status: 403,
  });
  await assert.rejects(admin.demo("Studio", ""), { status: 403 });
  await assert.rejects(admin.admin(), { status: 401 });
  await admin.demo("Studio", key);
  await other.demo("Garden", key);
  await assert.rejects(admin.access((await admin.me()).id, false), {
    status: 403,
  });
  const first = await admin.invite(email),
    next = await admin.invite(email);
  await assert.rejects(one.redeem(email, first.code), { status: 400 });
  await assert.rejects(one.redeem("other@example.test", next.code), {
    status: 400,
  });
  const race = await Promise.allSettled([
    one.redeem(email, next.code),
    two.redeem(email, next.code),
  ]);
  assert.equal(race.filter((r) => r.status === "fulfilled").length, 1);
  const [member, second] =
    race[0].status === "fulfilled" ? [one, two] : [two, one];
  const { id } = await member.me();
  await assert.rejects(member.admin(), { status: 403 });
  await assert.rejects(member.invite(email), { status: 403 });
  await assert.rejects(other.access(id, false), { status: 409 });
  assert.deepEqual(
    (await other.admin()).events.map((e) => e.action),
    ["Signed in"],
  );
  await second.redeem(email, (await admin.invite(email)).code);
  const pending = await admin.invite(email);
  const snapshot = await admin.admin();
  assert(!JSON.stringify(snapshot).includes(pending.code));
  await assert.rejects(other.revoke(snapshot.invites[0].id), { status: 404 });
  await admin.access(id, false);
  await assert.rejects(member.me(), { status: 401 });
  await admin.access(id, true);
  const history = (await admin.admin()).events;
  for (const reason of [
    "Revoked invite on replacement",
    "Revoked invite on suspension",
    "Restored access",
  ]) {
    assert(
      history.some(
        (e) =>
          e.action === reason &&
          e.actor === "alex@example.test" &&
          e.subject === email,
      ),
    );
  }
  await assert.rejects(second.me(), { status: 401 });
  await assert.rejects(member.redeem(email, pending.code), { status: 400 });
  await member.redeem(email, (await admin.invite(email)).code);
  assert.equal((await member.me()).id, id);
  const revoked = await admin.invite(email);
  await admin.revoke((await admin.admin()).invites[0].id);
  await assert.rejects(member.redeem(email, revoked.code), { status: 400 });
  const expired = await admin.invite(email);
  clock += 7 * 86400000;
  await assert.rejects(admin.me(), { status: 401 });
  await assert.rejects(member.redeem(email, expired.code), { status: 400 });
  await admin.demo("Studio", key);
  assert.equal((await admin.admin()).invites[0].state, "Expired");
  await admin.logout();
  await assert.rejects(admin.me(), { status: 401 });
});
test("a request for another signed-in account is rejected without changes", async (t) => {
  const key = randomBytes(32).toString("hex"),
    server = createApp(":memory:", key);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.close();
  });
  const address = server.address();
  assert(address && typeof address === "object");
  const origin = `http://127.0.0.1:${address.port}`;
  // Tabs in the same profile share a cookie but can display different accounts.
  let cookie = "";
  const tab = (expected?: number) =>
    client(async (path, init) => {
      const headers = new Headers(init?.headers);
      headers.set("origin", origin);
      headers.set("cookie", cookie);
      if (expected !== undefined)
        headers.set("X-Expected-Member", String(expected));
      const res = await fetch(origin + String(path), { ...init, headers });
      cookie = res.headers.get("set-cookie")?.split(";")[0] ?? cookie;
      return res;
    });
  const shared = tab(),
    email = "sam@example.test";
  await shared.demo("Studio", key);
  const stale = tab((await shared.me()).id);
  await shared.demo("Garden", key);
  await shared.redeem(email, (await shared.invite(email)).code);
  const member = (await shared.me()).id;
  await shared.demo("Garden", key);
  const current = tab((await shared.me()).id);
  await current.invite("lee@example.test");
  const before = await current.admin(),
    invite = before.invites[0].id;
  for (const attempt of [
    () => stale.admin(),
    () => stale.invite("kim@example.test"),
    () => stale.revoke(invite),
    () => stale.access(member, false),
  ])
    await assert.rejects(attempt, {
      status: 409,
      message: "Account changed. Check the workspace and try again.",
    });
  assert.deepEqual(await current.admin(), before);
  await current.revoke(invite);
  await current.access(member, false);
});
test("unexpected failures log only safe diagnostics and return a generic response", async (t) => {
  const log = t.mock.method(console, "error", () => {});
  const server = createApp(":memory:", randomBytes(32).toString("hex"), () => {
    throw Object.assign(Error("private detail"), {
      code: log.mock.callCount() === 0 ? "ENOENT" : "private code",
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.close();
  });
  const address = server.address();
  assert(address && typeof address === "object");
  const origin = `http://127.0.0.1:${address.port}`;
  for (const path of ["/v1/invites", "/v1/invites?private=query"]) {
    const response = await fetch(origin + path, {
      method: "POST",
      headers: {
        origin,
        "content-type": "application/json",
        cookie: "fixture=private",
      },
      body: JSON.stringify({ email: "private@example.test" }),
    });
    assert.equal(response.status, 500);
    assert.deepEqual(await response.json(), { error: "Local service error" });
  }
  assert.deepEqual(
    log.mock.calls.map((c) => c.arguments),
    ["/v1/invites", "unknown"].map((route) => [
      "Local service error",
      {
        method: "POST",
        route,
        kind: "Error",
        ...(route === "unknown" ? {} : { code: "ENOENT" }),
      },
    ]),
  );
});
test("navigation preferences cannot register or remove capabilities", () => {
  const entry = {
    id: "notes",
    label: "Notes",
    group: "Workspace",
    render: () => 1,
  };
  const registryView = registry([
    entry,
    { ...entry, id: "home", required: true },
  ]);
  assert.deepEqual(
    registryView.list(["notes", "home"]).map((m) => m.id),
    ["home"],
  );
  assert.equal(registryView.resolve("notes")?.render(), 1);
  assert.equal(registryView.resolve("missing"), undefined);
  assert.throws(() => registry([entry, entry]));
});

test("members, sessions and pending invitations survive a database restart", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "kit-"));
  const key = randomBytes(32).toString("hex");
  async function start() {
    const server = createApp(join(dir, "kit.sqlite"), key);
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    return server;
  }
  let server = await start();
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    rmSync(dir, { recursive: true });
  });
  function profile() {
    let cookie = "";
    return client(async (path, init) => {
      const address = server.address();
      assert(address && typeof address === "object");
      const origin = `http://127.0.0.1:${address.port}`;
      const res = await fetch(origin + path, {
        ...init,
        headers: { ...init?.headers, origin, cookie },
      });
      cookie = res.headers.get("set-cookie")?.split(";")[0] ?? cookie;
      return res;
    });
  }
  const admin = profile(),
    member = profile(),
    email = "sam@example.test";
  await admin.demo("Studio", key);
  await member.redeem(email, (await admin.invite(email)).code);
  const pending = await admin.invite("lee@example.test"),
    before = await admin.admin(),
    user = await member.me();
  await new Promise((resolve) => server.close(resolve));
  server = await start();
  assert.deepEqual(await member.me(), user);
  assert.deepEqual(await admin.admin(), before);
  await profile().redeem("lee@example.test", pending.code);
});

test(
  "a keep-alive client recovers after an oversized request",
  { timeout: 5000 },
  async (t) => {
    const key = randomBytes(32).toString("hex"),
      server = createApp(":memory:", key),
      agent = new Agent({ keepAlive: true, maxSockets: 1 });
    t.after(() => {
      agent.destroy();
      server.close();
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    assert(address && typeof address === "object");
    const origin = `http://127.0.0.1:${address.port}`;
    function post(body: string) {
      return new Promise<number | undefined>((resolve, reject) => {
        const req = request(
          origin + "/v1/demo",
          {
            agent,
            method: "POST",
            headers: { origin, "content-type": "application/json" },
          },
          (res) => {
            res.on("error", reject);
            res.on("end", () => resolve(res.statusCode));
            res.resume();
          },
        );
        req.on("error", reject);
        req.end(body);
      });
    }
    const valid = JSON.stringify({ key, team: "Studio" });
    assert.equal(await post(valid), 200);
    for (const size of [4097, 300_000, 300_000]) {
      assert.equal(await post("x".repeat(size)), 413);
      assert.equal(await post(valid), 200);
    }
  },
);
