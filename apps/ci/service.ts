import {
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
} from "node:crypto";
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { once } from "node:events";
import { openQueue } from "../../packages/ci/queue.ts";
import { github, webhook } from "../../packages/ci/github.ts";
import { git, work, imagePattern } from "../../packages/ci/worker.ts";
import { authentic, diagnose, evidence } from "../../packages/ci/evidence.ts";
import { validate } from "../../packages/ci/model.ts";
import { nativeWork, xcodeConfig } from "../../packages/ci/xcode.ts";

process.umask(0o077);
const [command, arg] = process.argv.slice(2),
  env = process.env;
function required(name: string) {
  const value = env[name];
  if (!value) {
    console.error(`Missing ${name}`);
    throw Error();
  }
  return value;
}
function number(name: string) {
  const n = Number(required(name));
  if (!Number.isSafeInteger(n) || n <= 0) throw Error();
  return n;
}
async function main() {
  const root = resolve(env.KIT_CI_HOME || ".data/ci");
  mkdirSync(root, { recursive: true });
  const privatePath = resolve(root, "evidence.key"),
    publicPath = resolve(root, "evidence.pub");
  if (command === "keygen") {
    const pair = generateKeyPairSync("ed25519");
    writeFileSync(
      privatePath,
      pair.privateKey.export({ type: "pkcs8", format: "pem" }),
      { flag: "wx" },
    );
    writeFileSync(
      publicPath,
      pair.publicKey.export({ type: "spki", format: "pem" }),
      { flag: "wx" },
    );
    return;
  }
  if (command === "verify") {
    const report = JSON.parse(readFileSync(arg, "utf8"));
    if (!authentic(report, createPublicKey(readFileSync(publicPath))))
      throw Error();
    console.log(
      "Signature valid. Check the revision, profile and status before release.",
    );
    return;
  }
  const repo = required("KIT_CI_REPO"),
    remote = repo.includes("/"),
    native = Object.keys(env).some((k) => k.startsWith("KIT_XCODE_"))
      ? xcodeConfig(env)
      : undefined,
    profile = native
      ? `Xcode ${JSON.stringify(native)}`
      : env.KIT_CI_IMAGE || "syntax";
  if (
    validate(repo, [], remote) ||
    (native
      ? remote ||
        env.KIT_CI_IMAGE ||
        !env.KIT_CI_HOME ||
        process.platform !== "darwin"
      : profile !== "syntax" && !imagePattern.test(profile))
  )
    throw Error();
  const app = remote
    ? {
        repo,
        repositoryId: number("KIT_GITHUB_REPO_ID"),
        installationId: number("KIT_GITHUB_INSTALLATION"),
      }
    : undefined;
  const dir = remote
    ? resolve(root, "objects.git")
    : realpathSync(required("KIT_CI_CHECKOUT"));
  const source = app ? `github:${app.repositoryId}:${app.installationId}` : dir;
  const queue = openQueue(resolve(root, "queue.sqlite"), {
    repo,
    source,
    profile,
  });
  const id = Number(arg);
  try {
    switch (command) {
      case "enqueue": {
        if (remote) throw Error();
        const sha = git(dir, [
          "rev-parse",
          "--verify",
          "refs/heads/main^{commit}",
        ])
          .toString()
          .trim();
        console.log("Job", queue.enqueue(sha).id);
        break;
      }
      case "history":
        console.log(JSON.stringify(queue.history(), null, 2));
        break;
      case "retry": {
        const job = queue.retry(id);
        if (!job) throw Error();
        console.log("Job", job.id);
        break;
      }
      case "cancel":
        if (!queue.cancel(id)) throw Error();
        break;
      case "webhook": {
        if (!app) throw Error();
        const server = webhook(
          queue,
          app,
          required("KIT_GITHUB_WEBHOOK_SECRET"),
        );
        server.listen(4180, "127.0.0.1");
        await once(server, "listening");
        console.log("Listening on 127.0.0.1:4180/github");
        await once(server, "close");
        break;
      }
      case "worker":
      case "once": {
        const client = app
          ? github(
              app,
              number("KIT_GITHUB_APP_ID"),
              readFileSync(required("KIT_GITHUB_KEY_FILE"), "utf8"),
            )
          : undefined;
        if (client) git(root, ["init", "--bare", dir]);
        do {
          const status = native
            ? await nativeWork(queue, dir, root, native)
            : await work(queue, dir, client?.token);
          if (status !== "idle" || command === "once") console.log(status);
          if (status === "interrupted") break;
          if (client) {
            try {
              await client.flush(queue);
            } catch {
              console.error("GitHub report pending");
              if (command === "once") process.exitCode = 1;
            }
          }
          if (command === "once") {
            if (!["idle", "passed"].includes(status)) process.exitCode = 1;
            break;
          }
          await sleep(status === "held" ? 60000 : 3000);
        } while (true);
        break;
      }
      case "diagnose":
        await diagnose(
          queue,
          id,
          required("KIT_CI_MODEL"),
          required("OPENROUTER_API_KEY"),
        );
        break;
      case "evidence": {
        const report = evidence(
          queue,
          id,
          createPrivateKey(readFileSync(privatePath)),
        );
        writeFileSync(resolve(root, `job-${id}.json`), JSON.stringify(report), {
          flag: "wx",
        });
        break;
      }
      default:
        console.error(
          "Use enqueue, history, once, worker, cancel, retry, webhook, diagnose, keygen, evidence or verify.",
        );
        process.exitCode = 1;
    }
  } finally {
    queue.close();
  }
}
main().catch(() => {
  console.error(
    "CI command failed. Check configuration, job state and file permissions.",
  );
  process.exitCode = 1;
});
