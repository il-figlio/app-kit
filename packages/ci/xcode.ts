import { execFileSync, spawn } from "node:child_process";
import { closeSync, mkdirSync, openSync, realpathSync, rmSync } from "node:fs";
import { join } from "node:path";
import { setImmediate as turn } from "node:timers/promises";
import { capacity, checkout } from "./worker.ts";
import type { Queue, Result } from "./queue.ts";

export function xcodeConfig(env: NodeJS.ProcessEnv) {
  const project = env.KIT_XCODE_PROJECT,
    scheme = env.KIT_XCODE_SCHEME,
    action = env.KIT_XCODE_ACTION || "simulator";
  if (
    !project ||
    !/^(?:[\w][\w -]*\/)*[\w][\w .-]*\.(?:xcworkspace|xcodeproj)$/.test(
      project,
    ) ||
    !scheme ||
    !/^[\w][\w .-]*$/.test(scheme) ||
    !["simulator", "macos", "archive"].includes(action)
  )
    throw Error("Invalid Xcode configuration");
  const team = env.KIT_XCODE_TEAM;
  if (
    team !== undefined &&
    (action !== "archive" || !/^[A-Z0-9]{10}$/.test(team))
  )
    throw Error("Signing requires an archive and a team ID");
  return { project, scheme, action, team };
}
type Config = ReturnType<typeof xcodeConfig>;
export function buildArgs(c: Config, root: string, out: string) {
  return [
    c.project.endsWith(".xcworkspace") ? "-workspace" : "-project",
    c.project,
    "-scheme",
    c.scheme,
    "-derivedDataPath",
    join(root, "DerivedData"),
    "-disableAutomaticPackageResolution",
    "-destination",
    `generic/platform=${c.action === "macos" ? "macOS" : c.action === "archive" ? "iOS" : "iOS Simulator"}`,
    "-configuration",
    c.action === "archive" ? "Release" : "Debug",
    c.team ? `DEVELOPMENT_TEAM=${c.team}` : "CODE_SIGNING_ALLOWED=NO",
    ...(c.action === "archive"
      ? ["-archivePath", join(out, "App.xcarchive"), "archive"]
      : ["build"]),
  ];
}

export function archiveInfo(archive: string) {
  const data = execFileSync(
    "/usr/bin/plutil",
    [
      "-extract",
      "ApplicationProperties",
      "json",
      "-o",
      "-",
      join(archive, "Info.plist"),
    ],
    { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
  );
  const properties = JSON.parse(data);
  if (
    !properties.CFBundleIdentifier ||
    !properties.CFBundleVersion ||
    !/^Applications\/[^/]+\.app$/.test(properties.ApplicationPath)
  )
    throw Error("Expected an app archive");
  return properties as {
    Team: string;
    SigningIdentity: string;
    CFBundleIdentifier: string;
    CFBundleVersion: string;
  };
}

// Xcode can execute project scripts. Only explicitly trusted local queues may use it.
export async function nativeWork(
  queue: Queue,
  dir: string,
  root: string,
  c: Config,
) {
  if (
    process.platform !== "darwin" ||
    queue.project.source !== dir ||
    !capacity(root) ||
    !capacity(dir) ||
    !capacity(process.env.HOME!)
  )
    return "held";
  const job = queue.claim(35 * 60000);
  if (!job) return "idle";
  const out = join(root, "jobs", String(job.id)),
    src = join(out, "source");
  let result: Result = { code: "source", exit: null, files: 0 };
  let created = false;
  let interrupted: NodeJS.Signals | undefined;
  let group: number | undefined;
  function stop() {
    if (!group) return;
    try {
      process.kill(-group, "SIGKILL");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
    }
  }
  function interrupt(signal: NodeJS.Signals) {
    interrupted = signal;
    stop();
  }
  process.on("SIGINT", interrupt);
  process.on("SIGTERM", interrupt);
  try {
    mkdirSync(join(root, "jobs"), { recursive: true });
    mkdirSync(out);
    created = true;
    checkout(dir, job.sha, out);
    await turn();
    if (interrupted) throw Error();
    if (!realpathSync(join(src, c.project)).startsWith(realpathSync(src) + "/"))
      throw Error();
    const log = openSync(join(out, "xcode.log"), "wx", 0o600);
    try {
      const child = spawn("/usr/bin/xcodebuild", buildArgs(c, root, out), {
        cwd: src,
        detached: true,
        stdio: ["ignore", log, log],
        env: {
          HOME: process.env.HOME,
          USER: process.env.USER,
          PATH: "/usr/bin:/bin:/usr/sbin:/sbin",
          TMPDIR: process.env.TMPDIR,
        },
      });
      group = child.pid;
      const deadline = Date.now() + 30 * 60000;
      let timedOut = false;
      const exit = await new Promise<number | null>((resolve, reject) => {
        const timer = setInterval(() => {
          timedOut = Date.now() >= deadline;
          if (timedOut || queue.get(job.id)?.lease !== job.lease) stop();
        }, 1000);
        child.once("error", reject);
        child.once("close", (code) => {
          clearInterval(timer);
          resolve(code);
        });
      });
      let ok = exit === 0;
      if (ok && c.action === "archive") {
        try {
          const info = archiveInfo(join(out, "App.xcarchive"));
          if (c.team) ok = info.Team === c.team && !!info.SigningIdentity;
        } catch {
          ok = false;
        }
      }
      result = {
        code: timedOut ? "timeout" : ok ? "clean" : "xcode",
        exit,
        files: 0,
      };
    } finally {
      closeSync(log);
    }
  } catch {
    /* Never include paths, build output or environment in shared results. */
  } finally {
    // Synchronous Git and plutil calls delay signal delivery. Let it run first.
    await turn();
    process.off("SIGINT", interrupt);
    process.off("SIGTERM", interrupt);
    if (interrupted) {
      queue.cancel(job.id);
      process.exitCode = interrupted === "SIGINT" ? 130 : 143;
    }
    if (created) rmSync(src, { recursive: true, force: true });
  }
  if (interrupted) return "interrupted";
  return queue.finish(job, result) ? queue.get(job.id)!.status : "discarded";
}
