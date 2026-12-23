import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import {
  createHmac,
  generateKeyPairSync,
  randomBytes,
  verify,
} from "node:crypto";
import { once } from "node:events";
import { spawn, spawnSync } from "node:child_process";
import { Agent, request } from "node:http";
import { setTimeout as sleep } from "node:timers/promises";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
  readFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openQueue, leaseMs, monitor } from "../packages/ci/queue.ts";
import { webhook, github } from "../packages/ci/github.ts";
import { git, containerArgs } from "../packages/ci/worker.ts";
import { diagnose, evidence, authentic } from "../packages/ci/evidence.ts";

const project = {
    repo: "sample/notes",
    source: "github:11:22",
    profile: "syntax",
  },
  sha = "a".repeat(40),
  ok = { code: "clean", files: 1, exit: 0 } as const;
function temp(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "kit-ci-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}
test("runner refuses unrelated directories and invalid queue names before provisioning", (t) => {
  const dir = temp(t);
  const sentinel = join(dir, "runner");
  writeFileSync(sentinel, "keep");
  const install = spawnSync("bash", ["apps/ci/install.sh"], {
    env: { PATH: process.env.PATH, KIT_RUNNER_HOME: dir },
    encoding: "utf8",
  });
  assert.equal(install.status, 1);
  assert.match(install.stderr, /belongs to something else|not root/);
  assert.equal(readFileSync(sentinel, "utf8"), "keep");
  for (const args of [
    ["enqueue", "../other", dir],
    ["retry", "notes", "1;exit"],
    ["history", "a/b"],
  ]) {
    assert.equal(spawnSync("bash", ["apps/ci/runner.sh", ...args]).status, 2);
  }
});
test("two queue connections fence expired and canceled workers and deduplicate attempts", (t) => {
  let now = 100;
  const file = join(temp(t), "db");
  const a = openQueue(file, project, () => now),
    b = openQueue(file, project, () => now);
  t.after(() => {
    a.close();
    b.close();
  });
  assert.throws(() => openQueue(file, { ...project, source: "other" }));
  assert.equal(a.enqueue(sha).id, b.enqueue(sha).id);
  b.enqueue("b".repeat(40));
  const old = a.claim()!;
  assert.equal(old.sha, sha);
  assert.equal(b.claim(), undefined);
  now += leaseMs;
  assert(!a.finish(old, ok));
  const next = b.claim()!;
  assert.equal(next.id, 2);
  assert.equal(a.get(1)?.status, "failed");
  assert(b.cancel(next.id));
  assert(!a.finish(next, ok));
  assert.equal(a.retry(1)?.attempt, 2);
  assert(!b.retry(1));
  assert.equal(b.enqueue(sha).id, 3);
  const retry = a.claim()!;
  assert(b.finish(retry, ok));
  assert(!a.cancel(retry.id));
  assert(!a.retry(retry.id));
  const view = monitor(file, "Studio");
  assert.equal(view.snapshot()?.jobs[0].status, "passed");
  assert(!JSON.stringify(view.snapshot()).includes("lease"));
});
function emptyRepo(t: TestContext) {
  const dir = temp(t);
  git(dir, ["init", "-b", "main"]);
  git(dir, ["config", "user.name", "App Kit Test"]);
  git(dir, ["config", "user.email", "ci@example.test"]);
  return dir;
}
function fixtureRepo(t: TestContext) {
  const dir = emptyRepo(t);
  mkdirSync(join(dir, "test"));
  writeFileSync(join(dir, "Notes.xcodeproj"), "fixture");
  writeFileSync(join(dir, ".gitattributes"), "test export-ignore\n");
  writeFileSync(join(dir, "pass.test.mjs"), "export {};");
  writeFileSync(join(dir, "test/fail.test.mjs"), 'throw Error("must run");');
  git(dir, ["add", "."]);
  git(dir, ["commit", "-m", "Synthetic checks"]);
  assert.equal(
    git(dir, ["log", "-1", "--format=%B"]).toString().trim(),
    "Synthetic checks",
  );
  return dir;
}
test("Docker receives tracked tests even when release exports omit them", (t) => {
  const repo = fixtureRepo(t),
    home = temp(t),
    bare = join(home, "bare.git");
  git(repo, ["clone", "--bare", ".", bare]);
  writeFileSync(
    join(home, "docker"),
    `#!/bin/sh\ncat > "$(dirname "$0")/snapshot.tar"\n`,
    { mode: 0o700 },
  );
  const env = {
    PATH: home + ":" + process.env.PATH,
    KIT_CI_HOME: home,
    KIT_CI_CHECKOUT: bare,
    KIT_CI_REPO: "sample",
    KIT_CI_IMAGE: "node@sha256:" + "1".repeat(64),
  };
  const run = (cmd: string) =>
    spawnSync(process.execPath, ["apps/ci/service.ts", cmd], {
      env,
      encoding: "utf8",
    });
  assert.equal(run("enqueue").status, 0);
  assert.equal(run("once").status, 0);
  const snapshot = join(home, "snapshot.tar");
  const files = spawnSync("tar", ["-tf", snapshot], { encoding: "utf8" })
    .stdout.trim()
    .split("\n");
  assert.deepEqual(
    files,
    git(repo, ["ls-files"]).toString().trim().split("\n"),
  );
  assert.equal(
    spawnSync("tar", ["-xOf", snapshot, "test/fail.test.mjs"], {
      encoding: "utf8",
    }).stdout,
    readFileSync(join(repo, "test/fail.test.mjs"), "utf8"),
  );
});
for (const signal of ["SIGINT", "SIGTERM"] as const)
  test(
    `native worker cancels its process group on ${signal}`,
    { skip: process.platform !== "darwin", timeout: 12000 },
    async (t) => {
      const dir = fixtureRepo(t),
        home = temp(t),
        env = {
          PATH: process.env.PATH,
          HOME: process.env.HOME,
          KIT_CI_HOME: home,
          KIT_CI_CHECKOUT: dir,
          KIT_CI_REPO: "sample",
          KIT_XCODE_PROJECT: "Notes.xcodeproj",
          KIT_XCODE_SCHEME: "Notes",
        };
      const cli = (cmd: string) =>
        spawnSync(process.execPath, ["apps/ci/service.ts", cmd], {
          env,
          encoding: "utf8",
        });
      assert.equal(cli("enqueue").status, 0);
      const preload = `import cp from 'node:child_process';import {syncBuiltinESMExports} from 'node:module';const spawn=cp.spawn;cp.spawn=(file,args,opts)=>file==='/usr/bin/xcodebuild'?spawn('/bin/sleep',['30'],opts):spawn(file,args,opts);syncBuiltinESMExports();`;
      const child = spawn(
        process.execPath,
        [
          "--import",
          "data:text/javascript," + encodeURIComponent(preload),
          "apps/ci/service.ts",
          "worker",
        ],
        { env },
      );
      const closed = once(child, "close");
      let pid = 0;
      t.after(() => {
        child.kill("SIGKILL");
        if (pid)
          try {
            process.kill(-pid, "SIGKILL");
          } catch {}
      });
      for (let n = 0; n < 100 && !pid; n++) {
        await sleep(40);
        pid = Number(
          spawnSync(
            "/usr/bin/pgrep",
            ["-P", String(child.pid), "-x", "sleep"],
            { encoding: "utf8" },
          ).stdout.trim(),
        );
      }
      assert(pid > 0);
      child.kill(signal);
      assert.equal((await closed)[0], signal === "SIGINT" ? 130 : 143);
      assert.throws(() => process.kill(-pid, 0), { code: "ESRCH" });
      pid = 0;
      assert.equal(JSON.parse(cli("history").stdout)[0].status, "canceled");
      assert(!existsSync(join(home, "jobs/1/source")));
    },
  );
test(
  "native worker stops when Ctrl-C interrupts the source checkout",
  { skip: process.platform !== "darwin", timeout: 12000 },
  async (t) => {
    const dir = fixtureRepo(t),
      home = temp(t),
      mark = join(home, "checkout-started"),
      env = {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        KIT_CI_HOME: home,
        KIT_CI_CHECKOUT: dir,
        KIT_CI_REPO: "sample",
        KIT_XCODE_PROJECT: "Notes.xcodeproj",
        KIT_XCODE_SCHEME: "Notes",
      };
    // Hold the checkout open long enough to interrupt it.
    writeFileSync(
      join(dir, ".git/info/attributes"),
      "pass.test.mjs filter=slow\n",
    );
    git(dir, ["config", "filter.slow.smudge", `touch "${mark}"; sleep 3; cat`]);
    const cli = (cmd: string) =>
      spawnSync(process.execPath, ["apps/ci/service.ts", cmd], {
        env,
        encoding: "utf8",
      });
    assert.equal(cli("enqueue").status, 0);
    const child = spawn(process.execPath, ["apps/ci/service.ts", "worker"], {
      env,
      detached: true,
    });
    const closed = once(child, "close");
    t.after(() => {
      try {
        process.kill(-child.pid!, "SIGKILL");
      } catch {}
    });
    for (let n = 0; n < 100 && !existsSync(mark); n++) await sleep(40);
    assert(existsSync(mark));
    // A terminal signals the whole foreground group, including Git.
    process.kill(-child.pid!, "SIGINT");
    const code = await Promise.race([
      closed.then(([code]) => code),
      sleep(3000, "still running", { ref: false }),
    ]);
    assert.equal(code, 130);
    assert.equal(JSON.parse(cli("history").stdout)[0].status, "canceled");
    assert(!existsSync(join(home, "jobs/1/source")));
  },
);
test("CLI survives restarts and parses the exact main revision without running scripts", (t) => {
  const dir = emptyRepo(t),
    home = join(dir, "state");
  const cli = (...args: string[]) =>
    spawnSync(process.execPath, ["apps/ci/service.ts", ...args], {
      env: {
        PATH: process.env.PATH,
        KIT_CI_REPO: "demo",
        KIT_CI_HOME: home,
        KIT_CI_CHECKOUT: dir,
      },
      encoding: "utf8",
    });
  function revision(text: string) {
    writeFileSync(join(dir, "check.mjs"), text);
    git(dir, ["add", "check.mjs"]);
    git(dir, ["commit", "-m", "Synthetic fixture"]);
    assert.equal(
      git(dir, ["log", "-1", "--format=%B"]).toString().trim(),
      "Synthetic fixture",
    );
    return git(dir, ["rev-parse", "HEAD"]).toString().trim();
  }
  const good = revision('throw Error("never execute")');
  assert.equal(cli("enqueue").status, 0);
  assert.equal(cli("enqueue").status, 0);
  const bad = revision("export const = ;");
  assert.equal(cli("enqueue").status, 0);
  assert.equal(cli("once").stdout.trim(), "passed");
  assert.equal(cli("once").stdout.trim(), "failed");
  const jobs = JSON.parse(cli("history").stdout);
  assert.equal(jobs.length, 2);
  assert.equal(jobs[0].sha, bad);
  assert.equal(JSON.parse(jobs[0].result).code, "syntax");
  assert.equal(jobs[1].sha, good);
  assert.equal(cli("keygen").status, 0);
  assert.equal(cli("evidence", "1").status, 0);
  const report = join(home, "job-1.json");
  assert.equal(cli("verify", report).status, 0);
  assert.equal(
    JSON.parse(JSON.parse(readFileSync(report, "utf8")).payload).revision,
    good,
  );
});
test(
  "oversized webhooks release the keep-alive connection",
  { timeout: 5000 },
  async (t) => {
    const q = openQueue(":memory:", project),
      server = webhook(
        q,
        { repo: project.repo, repositoryId: 11, installationId: 22 },
        "fixture",
      ),
      agent = new Agent({ keepAlive: true, maxSockets: 1 });
    t.after(() => {
      agent.destroy();
      server.close();
      q.close();
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const addr = server.address();
    assert(addr && typeof addr === "object");
    const url = `http://127.0.0.1:${addr.port}/github`;
    function post(size: number) {
      return new Promise<number | undefined>((resolve, reject) => {
        const req = request(url, { method: "POST", agent }, (res) => {
          res.on("end", () => resolve(res.statusCode));
          res.resume();
        });
        req.on("error", reject);
        req.end(Buffer.alloc(size));
      });
    }
    assert.equal(await post(8 * 1024 ** 2), 413);
    assert.equal(await post(10), 401);
  },
);
test("raw GitHub push signatures, source binding, replay and checks delivery recovery", async (t) => {
  let now = 100;
  const q = openQueue(":memory:", project, () => now),
    secret = randomBytes(32).toString("hex"),
    app = { repo: project.repo, repositoryId: 11, installationId: 22 };
  const server = webhook(q, app, secret);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.close();
    q.close();
  });
  const addr = server.address();
  assert(addr && typeof addr === "object");
  const url = `http://127.0.0.1:${addr.port}/github`;
  async function push(overrides: object = {}, tamper = false) {
    const body = JSON.stringify({
      ref: "refs/heads/main",
      after: sha,
      repository: { id: 11, full_name: project.repo, fork: false },
      installation: { id: 22 },
      ...overrides,
    });
    const signature = createHmac("sha256", secret).update(body).digest("hex");
    return (
      await fetch(url, {
        method: "POST",
        headers: {
          "x-hub-signature-256": "sha256=" + signature,
          "x-github-event": "push",
        },
        body: body + (tamper ? " " : ""),
      })
    ).status;
  }
  assert.equal(await push({}, true), 401);
  assert.equal(await push({ installation: { id: 23 } }), 403);
  assert.equal(await push({ ref: "refs/heads/dev" }), 204);
  assert.equal(await push({ after: "HEAD" }), 400);
  assert.equal(q.history().length, 0);
  assert.equal(await push(), 202);
  assert.equal(await push(), 202);
  assert.equal(q.history().length, 1);
  q.finish(q.claim()!, ok);
  const keys = generateKeyPairSync("rsa", { modulusLength: 2048 });
  let posts = 0;
  const checks: object[] = [];
  const mock: typeof fetch = async (url, init) => {
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    if (String(url).endsWith("/access_tokens")) {
      const [head, data, sig] = new Headers(init?.headers)
        .get("authorization")!
        .slice(7)
        .split(".");
      assert(
        verify(
          "RSA-SHA256",
          Buffer.from(head + "." + data),
          keys.publicKey,
          Buffer.from(sig, "base64url"),
        ),
      );
      assert.deepEqual(body.repository_ids, [11]);
      assert.deepEqual(body.permissions, { checks: "write" });
      return Response.json({ token: "fixture" });
    }
    if (init?.method === "GET") return Response.json({ check_runs: checks });
    posts++;
    if (body.head_sha === "b".repeat(40))
      return new Response(null, { status: 422 });
    if (body.head_sha === "c".repeat(40)) return Response.json({});
    assert.equal(body.head_sha, sha);
    assert.equal(body.conclusion, "success");
    checks.push(body);
    throw Error("lost response");
  };
  const client = github(
    app,
    33,
    keys.privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    mock,
  );
  await assert.rejects(client.flush(q), /lost response/);
  now += 60000;
  assert(q.pending());
  await client.flush(q);
  assert(!q.pending());
  assert.equal(posts, 1);
  for (const letter of ["b", "c"]) {
    q.enqueue(letter.repeat(40));
    q.finish(q.claim()!, ok);
  }
  await assert.rejects(client.flush(q));
  await client.flush(q);
  assert.equal(q.get(3)?.reported, 1);
  assert.equal(q.get(2)?.reported, 0);
  assert.equal(q.pending(), undefined);
  now += 60000;
  assert.equal(q.pending()?.id, 2);
});
test("advice sends only bounded metadata and cannot alter signed results", async (t) => {
  const q = openQueue(":memory:", project);
  t.after(q.close);
  q.enqueue(sha);
  q.finish(q.claim()!, { code: "syntax", files: 2, exit: 1 });
  const pair = generateKeyPairSync("ed25519");
  const report = evidence(q, 1, pair.privateKey);
  let calls = 0;
  const mock: typeof fetch = async (_, init) => {
    calls++;
    const body = String(init?.body);
    assert(!body.includes(sha) && !body.includes(project.repo));
    assert(body.includes("syntax"));
    return Response.json({
      choices: [{ message: { content: "Check the parser." } }],
    });
  };
  await diagnose(q, 1, "fixture", "fixture", mock);
  await diagnose(q, 1, "fixture", "fixture", mock);
  assert.equal(calls, 1);
  assert.equal(q.get(1)?.status, "failed");
  assert.equal(q.get(1)?.advice, "Check the parser.");
  assert.deepEqual(evidence(q, 1, pair.privateKey), report);
  assert(authentic(report, pair.publicKey));
  assert(
    !authentic(
      { ...report, payload: report.payload.replace("failed", "passed") },
      pair.publicKey,
    ),
  );
});
test("container policy rejects tags and forbids network, writable root and host binds", () => {
  assert.throws(() => containerArgs("node:latest", "test"));
  const args = containerArgs("node@sha256:" + "1".repeat(64), "test");
  for (const flag of [
    "--network=none",
    "--read-only",
    "--pull=never",
    "--cap-drop=ALL",
    "--user=65534:65534",
    "--memory=1g",
    "--pids-limit=96",
  ])
    assert(args.includes(flag));
  assert(!args.some((a) => /^(-v|--mount|--volume|--privileged)/.test(a)));
});
