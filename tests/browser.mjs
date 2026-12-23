import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { monitor, openQueue } from "../packages/ci/queue.ts";
import { once } from "node:events";
import { DatabaseSync } from "node:sqlite";
import { chromium } from "playwright";
import { createApp } from "../apps/server/server.ts";

let browser;
before(async () => {
  browser = await chromium.launch({ channel: "chrome" });
});
after(() => browser?.close());
const email = "sam@example.test";
const row = (p) => p.locator(".row").filter({ hasText: email });
const button = (p, name) => p.getByRole("button", { name, exact: true });
const go = (p, name) => p.getByRole("link", { name, exact: true }).click();
const focus = (p) => p.evaluate(() => window.dispatchEvent(new Event("focus")));
const settled = (p) =>
  p.evaluate(
    () =>
      new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
async function fixture(t, ci) {
  const key = randomBytes(32).toString("hex"),
    server = createApp(":memory:", key, Date.now, ci);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = `http://127.0.0.1:${server.address().port}`;
  t.after(() => {
    server.close();
  });
  async function open() {
    const context = await browser.newContext();
    t.after(() => context.close());
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    await page.goto(base);
    await page.waitForSelector("main[aria-busy=false]");
    return page;
  }
  async function login(p, team = "Studio") {
    await p.selectOption("select[name=team]", team);
    await p.setInputFiles("input[type=file]", {
      name: "admin.key",
      mimeType: "application/octet-stream",
      buffer: Buffer.from(key),
    });
    await button(p, "Open console").click();
    await p.locator("nav[aria-label=Modules]").waitFor();
  }
  const admin = await open();
  await login(admin);
  await go(admin, "Invites");
  await admin.fill("input[type=email]", email);
  await button(admin, "Create invite").click();
  const code = await admin.inputValue("dialog input");
  await button(admin, "Close").click();
  assert(
    await button(admin, "Create invite").evaluate(
      (el) => el === document.activeElement,
    ),
  );
  const member = await open();
  await button(member, "Join with code").click();
  await member.fill("input[type=email]", email);
  await member.fill("input[type=password]", code);
  await button(member, "Join workspace").click();
  await member.getByText("Access granted").waitFor();
  await go(admin, "People");
  await button(admin, "Refresh").click();
  await row(admin).waitFor();
  assert(
    await button(admin, "Refresh").evaluate(
      (el) => el === document.activeElement,
    ),
  );
  return { admin, member, open, login, base };
}

test("Activity survives reload and hiding; unknown hashes have a way back", async (t) => {
  const { admin: p, base } = await fixture(t);
  for (const hidden of [false, true]) {
    if (hidden) {
      await go(p, "Module Studio");
      await p.getByLabel("Activity").uncheck();
      await button(p, "Apply changes").click();
    }
    await p.goto(base + "/#activity");
    await p.reload();
    await p.getByRole("heading", { name: "Activity" }).waitFor();
    assert.equal(
      await p.getByRole("link", { name: "Activity" }).count(),
      hidden ? 0 : 1,
    );
  }
  await p.goto(base + "/#unknown");
  await go(p, "Back to People");
  await row(p).waitFor();
});

async function holdRefresh(p) {
  const gate = Promise.withResolvers();
  await p.route("**/v1/me", (r) => gate.promise.then(() => r.continue()), {
    times: 1,
  });
  const started = p.waitForRequest("**/v1/me");
  await focus(p);
  await started;
  await settled(p);
  return gate.resolve;
}
test("Suspend during delayed refresh sends access and updates the row", async (t) => {
  const { admin: p } = await fixture(t);
  await row(p).click();
  const release = await holdRefresh(p);
  const sent = p.waitForResponse("**/v1/access");
  try {
    await button(p, "Suspend access").click({ timeout: 1500 });
  } finally {
    release();
  }
  assert.equal((await sent).status(), 200);
  await row(p)
    .getByText(/Suspended/)
    .waitFor();
});
test("People search retains focus and typing during refresh", async (t) => {
  const { admin: p } = await fixture(t);
  const search = p.getByRole("searchbox");
  await search.fill("sa");
  const release = await holdRefresh(p);
  const done = p.waitForResponse("**/v1/admin");
  await p.keyboard.type("m");
  release();
  await done;
  await settled(p);
  assert.equal(await search.inputValue(), "sam");
  assert(await search.evaluate((el) => el === document.activeElement));
});
test("a stale admin sees the conflict and new state across focus; a revoked member sees sign-in", async (t) => {
  const { admin, member, open, login } = await fixture(t);
  const other = await open();
  await login(other);
  await row(other).click();
  await row(admin).click();
  await button(admin, "Suspend access").click();
  await row(admin)
    .getByText(/Suspended/)
    .waitFor();
  const conflict = other.waitForResponse("**/v1/access");
  await button(other, "Suspend access").click();
  assert.equal((await conflict).status(), 409);
  await row(other)
    .getByText(/Suspended/)
    .waitFor();
  const alert = other.getByRole("alert");
  await alert.waitFor();
  const done = other.waitForResponse("**/v1/admin");
  await focus(other);
  await done;
  await settled(other);
  assert.equal(
    await alert.textContent(),
    "Member unavailable or already updated",
  );
  await focus(member);
  await member.getByText("Session ended. Sign in again.").waitFor();
});
test("Escape restores focus to the inspected person", async (t) => {
  const { admin: p } = await fixture(t);
  await row(p).click();
  await p.getByRole("dialog").waitFor();
  await p.keyboard.press("Escape");
  await p.getByRole("dialog").waitFor({ state: "detached" });
  assert(await row(p).evaluate((el) => el === document.activeElement));
});
test("studio drafts, persistence and workspace isolation on a narrow screen", async (t) => {
  const { admin: p, login } = await fixture(t);
  await p.setViewportSize({ width: 375, height: 760 });
  await go(p, "Identity Studio");
  await button(p, "Edit alex@example.test").click();
  await button(p, "Iris").click();
  await button(p, "Next pattern").click();
  const portrait = await p.locator(".canvas svg").innerHTML();
  await button(p, "Edit Orbit · Agent").click();
  await button(p, "Edit alex@example.test").click();
  assert.equal(await p.locator(".canvas svg").innerHTML(), portrait);
  await button(p, "Save identity").click();
  assert(
    await button(p, "Save identity").evaluate(
      (el) => el === document.activeElement,
    ),
  );
  await button(p, "Next pattern").click();
  await button(p, "Undo").click();
  assert(
    await button(p, "Undo").evaluate((el) => el === document.activeElement),
  );
  await go(p, "Module Studio");
  await p.getByLabel("Compact rows").check();
  await p.getByLabel("Metrics").uncheck();
  await button(p, "Discard").click();
  assert(await p.getByLabel("Metrics").isChecked());
  await p.getByLabel("Compact rows").check();
  await p.getByLabel("Metrics").uncheck();
  await button(p, "Apply changes").click();
  await go(p, "People");
  await p.reload();
  await p.locator(".compact").waitFor();
  assert.equal(
    await p
      .locator(".row")
      .filter({ hasText: "alex@example.test" })
      .locator("svg")
      .innerHTML(),
    portrait,
  );
  assert.equal(await p.getByRole("link", { name: "Metrics" }).count(), 0);
  await button(p, "Sign out").click();
  await login(p, "Garden");
  await go(p, "Metrics");
  assert.equal(await p.locator(".compact").count(), 0);
  for (const link of [
    "People",
    "Invites",
    "Activity",
    "Metrics",
    "Operations",
    "App Kit CI",
    "Identity Studio",
    "Module Studio",
  ]) {
    await go(p, link);
    await p.getByRole("heading", { name: link, exact: true }).waitFor();
    assert(
      await p.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      link,
    );
  }
});
test("CI monitor shows only its assigned workspace and refreshes from the worker database", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "kit-monitor-")),
    file = join(dir, "queue.sqlite");
  const q = openQueue(file, {
    repo: "example-notes",
    profile: "syntax",
    source: "local",
  });
  t.after(async () => {
    q.close();
    await rm(dir, { recursive: true, force: true });
  });
  const { admin: p, login } = await fixture(t, monitor(file, "Studio"));
  await go(p, "App Kit CI");
  await p.getByText("No jobs yet.").waitFor();
  q.enqueue("c".repeat(40));
  q.finish(q.claim(), { code: "syntax", files: 2, exit: 1 });
  await button(p, "Refresh").click();
  await p.getByText("failed", { exact: true }).waitFor();
  await p.locator(".kit-ci summary").click();
  await p.getByText(/Result: syntax/).waitFor();
  const db = new DatabaseSync(file);
  db.exec("DROP TABLE ci_jobs");
  db.close();
  await button(p, "Refresh").click();
  await p.getByText(/CI history unavailable/).waitFor();
  assert.equal(await button(p, "Reset demo").count(), 0);
  await go(p, "People");
  await row(p).waitFor();
  await button(p, "Sign out").click();
  await login(p, "Garden");
  await go(p, "App Kit CI");
  await button(p, "Reset demo").waitFor();
  assert.equal(await p.getByText("example-notes").count(), 0);
});
test("CI keeps the simulated GitHub installation inside its admin session", async (t) => {
  const { admin: p, login } = await fixture(t);
  await go(p, "App Kit CI");
  await go(p, "Repositories");
  await go(p, "+ Add repository");
  const click = (name) => button(p, name).click();
  await button(p, "Continue").press("Enter");
  await p.getByRole("heading", { name: "Review GitHub App access" }).waitFor();
  assert.equal(
    await p.evaluate(() => document.activeElement.textContent),
    "Review GitHub App access",
  );
  await click("Deny access");
  assert(await button(p, "Continue").isDisabled());
  await click("Simulate authorization");
  await click("Continue");
  await click("Add and run");
  await p.getByText("GitHub check", { exact: true }).waitFor();
  await go(p, "People");
  await go(p, "App Kit CI");
  await go(p, "Repositories");
  await click("Simulate push");
  await p.getByText(/demo\/notes · #850/).waitFor();
  await click("Sign out");
  await login(p, "Garden");
  await go(p, "App Kit CI");
  await go(p, "Repositories");
  await p.getByRole("heading", { name: "Repositories" }).waitFor();
  assert.equal(await button(p, "Simulate push").count(), 0);
});
test("Releases retains simulated distribution only within the active workspace", async (t) => {
  const { admin: p, login } = await fixture(t);
  await go(p, "Releases");
  await p.getByLabel("Internal group").selectOption("QA team");
  for (const name of ["Upload to Apple", "Check processing", "Share build"])
    await button(p, name).click();
  await go(p, "People");
  await go(p, "Releases");
  await p.getByText(/available to QA team/).waitFor();
  await button(p, "Sign out").click();
  await login(p, "Garden");
  await go(p, "Releases");
  assert.equal(await p.getByLabel("Internal group").inputValue(), "Core team");
  await button(p, "Upload to Apple").waitFor();
});
test("offline Releases blocks incompatible updates, supports rollback and restores config", async (t) => {
  const p = await browser.newPage({
    offline: true,
    viewport: { width: 390, height: 844 },
  });
  t.after(() => p.close());
  p.setDefaultTimeout(3000);
  await p.goto(
    new URL("../dist/releases.html#releases/update", import.meta.url).href,
  );
  const click = async (...names) => {
    for (const name of names) await button(p, name).click();
  };
  await p.getByLabel("Installed runtime").selectOption("74c10e");
  assert(await button(p, "Verify update").isDisabled());
  await p.getByLabel("Installed runtime").selectOption("9b32ac");
  await click("Verify update", "Start at 10%", "Pause");
  assert(await button(p, "Expand to 100%").isDisabled());
  await click("Resume", "Expand to 100%", "Roll back");
  await p.getByText(/Rolled back to embedded/).waitFor();
  await p.getByRole("link", { name: /Remote config/ }).click();
  const input = p.getByLabel(/Sync interval/);
  await input.fill("14");
  assert(await button(p, "Validate").isDisabled());
  await input.fill("15");
  await click(
    "Validate",
    "Edit value",
    "Validate",
    "Preview",
    "Apply setting",
    "Restore 60s",
  );
  await p.getByText(/Restored 60s default/).waitFor();
  await p.goBack();
  await button(p, "Verify update").waitFor();
  await click("Reset demo");
  await button(p, "Upload to Apple").waitFor();
  assert.equal(await p.locator(".rel-log>div").count(), 3);
  assert(
    await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
  );
});
test("offline CI pairs a runner, drains FIFO and exports a simulated retry", async (t) => {
  const p = await browser.newPage({
    offline: true,
    viewport: { width: 390, height: 844 },
  });
  t.after(() => p.close());
  p.setDefaultTimeout(4000);
  await p.goto(new URL("../dist/ci.html#run/848", import.meta.url).href);
  const click = (name) => button(p, name).click();
  await click("Retry workflow");
  await go(p, "Check runners");
  await go(p, "+ Install runner");
  await click("Continue");
  await click("Simulate low disk");
  assert(await button(p, "Continue").isDisabled());
  await click("Simulate healthy host");
  await click("Continue");
  await click("Register demo runner");
  await go(p, "#846 field-notes");
  await click("Finish demo run");
  await go(p, "Runners");
  await go(p, "#849 app-kit");
  await click("Finish demo run");
  const download = p.waitForEvent("download");
  await click("Download report");
  const report = JSON.parse(
    await readFile(await (await download).path(), "utf8"),
  );
  assert.equal(report.run.parent, 848);
  assert.equal(report.runner, "linux-04");
  assert.equal(report.releaseApproved, false);
  assert.equal(report.simulation, true);
});
test("offline local onboarding rejects duplicates and reuses the latest revision", async (t) => {
  const p = await browser.newPage({ offline: true });
  t.after(() => p.close());
  p.setDefaultTimeout(4000);
  await p.goto(new URL("../dist/ci.html#add", import.meta.url).href);
  const click = (name) => button(p, name).click();
  await p.getByLabel("Source").selectOption("local");
  await p.getByLabel("Repository name").fill("APP-KIT");
  await click("Continue");
  await p.getByText("That name is already in use.").waitFor();
  await p.getByLabel("Repository name").fill("demo-local");
  await click("Continue");
  await click("Verify demo checkout");
  await click("Continue");
  await click("Add and run");
  await p.getByText(/demo-local · #849/).waitFor();
  await go(p, "Runs");
  await click("Run workflow");
  await p.locator("dialog").getByLabel("Repository").selectOption("demo-local");
  await p.getByLabel("Revision").selectOption("existing");
  await click("Open existing run");
  await p.getByText(/demo-local · #849/).waitFor();
  await go(p, "Runs");
  await p.getByText("1–8 of 49 runs").waitFor();
});
test("a successful focus refresh clears only the transient refresh warning", async (t) => {
  const { admin: p } = await fixture(t);
  await p.route("**/v1/me", (r) => r.abort(), { times: 1 });
  await focus(p);
  const warning = p.getByText("Cannot refresh. Try again.");
  await warning.waitFor();
  await focus(p);
  await warning.waitFor({ state: "detached" });
  await row(p).waitFor();
});
test("a stale Studio tab cannot issue an invite after a shared cookie switches to Garden", async (t) => {
  const { admin: p, login, base } = await fixture(t);
  await go(p, "Invites");
  await p.fill("input[type=email]", "lee@example.test");
  const other = await p.context().newPage();
  await other.goto(base);
  await button(other, "Sign out").click();
  await login(other, "Garden");
  const response = p.waitForResponse("**/v1/invites");
  await p.locator("form").evaluate((form) => form.requestSubmit());
  assert.equal((await response).status(), 409);
  await p.getByText("Garden / Admin").waitFor();
  await p.getByText(/Account changed/).waitFor();
  assert.equal(await p.locator("li").count(), 0);
});
test("refresh recovers when the account changes between identity and snapshot", async (t) => {
  const { admin: p, login, base } = await fixture(t);
  const other = await p.context().newPage();
  await other.goto(base);
  await row(other).waitFor();
  const gate = Promise.withResolvers();
  const started = p.waitForRequest("**/v1/admin");
  await p.route(
    "**/v1/admin",
    async (r) => {
      await gate.promise;
      await r.continue();
    },
    { times: 1 },
  );
  await button(p, "Refresh").click();
  await started;
  try {
    await button(other, "Sign out").click();
    await login(other, "Garden");
  } finally {
    gate.resolve();
  }
  await p.getByText("Garden / Admin").waitFor();
  await p.getByText("nora@example.test").waitFor();
  assert.equal(await row(p).count(), 0);
  assert.equal(await p.getByRole("alert").count(), 0);
});
test("repeated revoke clicks send one request", async (t) => {
  const { admin: p } = await fixture(t);
  await go(p, "Invites");
  await p.fill("input[type=email]", "lee@example.test");
  await button(p, "Create invite").click();
  await button(p, "Close").click();
  const gate = Promise.withResolvers();
  let count = 0;
  await p.route("**/v1/revoke", async (r) => {
    count++;
    await gate.promise;
    await r.continue();
  });
  const started = p.waitForRequest("**/v1/revoke");
  const revoke = button(p, "Revoke");
  await revoke.click();
  await started;
  try {
    await revoke.evaluate((el) => el.click());
  } finally {
    gate.resolve();
  }
  await p.getByText("Revoked").waitFor();
  await p.waitForSelector("main[aria-busy=false]");
  assert.equal(count, 1);
  assert.equal(await p.getByRole("alert").count(), 0);
});
test("competing studio saves preserve the winner and let the other tab reload", async (t) => {
  const { admin: p, base } = await fixture(t);
  const other = await p.context().newPage();
  await other.goto(base + "/#modules");
  await go(p, "Module Studio");
  await p.getByLabel("Compact rows").check();
  await other.getByLabel("Metrics").uncheck();
  await Promise.all(
    [p, other].map((tab) => button(tab, "Apply changes").click()),
  );
  const stale = await Promise.race(
    [p, other].map(async (tab) => {
      await tab.getByText(/Preferences changed in another tab/).waitFor();
      return tab;
    }),
  );
  const winner = stale === p ? other : p;
  await winner.getByText("Changes applied").waitFor();
  await button(stale, "Reload saved preferences").click();
  assert(
    await stale.locator("h1").evaluate((el) => el === document.activeElement),
  );
  assert.equal(
    await stale.getByLabel("Compact rows").isChecked(),
    winner === p,
  );
  assert.equal(await stale.getByLabel("Metrics").isChecked(), winner === p);
  await stale.getByLabel("Show pixel identities").uncheck();
  await button(stale, "Apply changes").evaluate((el) => {
    el.click();
    el.click();
  });
  await stale.getByText("Changes applied").waitFor();
  await settled(stale);
  assert.equal(await stale.getByRole("alert").count(), 0);
  await winner.reload();
  assert.equal(
    await winner.getByLabel("Show pixel identities").isChecked(),
    false,
  );
  assert.equal(
    await winner.getByLabel("Compact rows").isChecked(),
    winner === p,
  );
  assert.equal(await winner.getByLabel("Metrics").isChecked(), winner === p);
});
test("an in-flight invite survives navigation and Enter does not submit twice", async (t) => {
  const { admin: p } = await fixture(t);
  await go(p, "Invites");
  await p.fill("input[type=email]", "lee@example.test");
  const gate = Promise.withResolvers();
  let count = 0;
  await p.route("**/v1/invites", async (r) => {
    count++;
    await gate.promise;
    await r.continue();
  });
  const started = p.waitForRequest("**/v1/invites");
  await button(p, "Create invite").click();
  await started;
  await p.locator("input[type=email]").press("Enter");
  await go(p, "People");
  gate.resolve();
  await p.getByRole("dialog", { name: "Invite created" }).waitFor();
  await p.waitForSelector("main[aria-busy=false]");
  assert.equal(count, 1);
});
test("metrics count actual events and simulated traces stay stable during inspection", async (t) => {
  const { admin: p } = await fixture(t);
  await go(p, "Metrics");
  await p.locator(".chart button:enabled").click();
  assert.equal(await p.locator("dialog li").count(), 3);
  await button(p, "Close").click();
  await go(p, "Operations");
  await p.clock.install();
  await button(p, "Start stream").click();
  await p.clock.fastForward(3100);
  await p.getByText(/5 requests/).waitFor();
  await p.locator(".row").first().click();
  await p.clock.fastForward(6100);
  await p.getByRole("dialog", { name: "Trace #5" }).waitFor();
  await button(p, "Close").click();
  await button(p, "Pause").click();
  await p.clock.fastForward(6000);
  assert.equal(await p.locator(".row").count(), 5);
});
