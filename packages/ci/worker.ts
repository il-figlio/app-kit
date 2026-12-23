import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, statfsSync } from "node:fs";
import { freemem, totalmem, tmpdir } from "node:os";
import { join } from "node:path";
import type { Queue, Result } from "./queue.ts";

// No inherited tokens, Git configuration, package hooks or Node preload flags.
const env = {
  PATH: process.env.PATH,
  HOME: "/nonexistent",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_TERMINAL_PROMPT: "0",
  GIT_NO_REPLACE_OBJECTS: "1",
};
export function git(
  dir: string,
  args: string[],
  extra: Record<string, string> = {},
) {
  const out = spawnSync(
    "git",
    [
      "-C",
      dir,
      "-c",
      "core.hooksPath=/dev/null",
      "-c",
      "http.followRedirects=false",
      ...args,
    ],
    {
      env: { ...env, ...extra },
      timeout: 30000,
      maxBuffer: 32 * 1024 * 1024,
      killSignal: "SIGKILL",
    },
  );
  if (out.status !== 0) throw Error("Git operation failed");
  return out.stdout;
}
// Release archives honor export-ignore and export-subst. CI needs the checkout.
export function checkout(dir: string, sha: string, out: string) {
  const src = join(out, "source");
  mkdirSync(src);
  const index = {
    GIT_INDEX_FILE: join(out, "index"),
    GIT_WORK_TREE: src,
    GIT_NO_LAZY_FETCH: "1",
  };
  git(dir, ["read-tree", sha], index);
  git(dir, ["checkout-index", "--all", "--prefix=" + src + "/"], index);
}
function testArchive(dir: string, sha: string) {
  const maxBuffer = 32 * 1024 * 1024;
  const entries = git(dir, ["ls-tree", "-rlz", sha]).toString().split("\0");
  let bytes = 0;
  for (const entry of entries) {
    if (!entry) continue;
    const size = /^\d+ blob [a-f0-9]+ +(\d+)\t/.exec(entry);
    if (!size || (bytes += Number(size[1])) > maxBuffer)
      throw Error("Unsupported or oversized snapshot");
  }
  const out = mkdtempSync(join(tmpdir(), "kit-tree-"));
  try {
    checkout(dir, sha, out);
    // Only leaf paths: the container user cannot change /work's ownership or mode.
    const tar = spawnSync("tar", ["-cf", "-", "--null", "-T", "-"], {
      cwd: join(out, "source"),
      input: git(dir, ["ls-tree", "-rz", "--name-only", sha]),
      env: { ...env, COPYFILE_DISABLE: "1" },
      maxBuffer,
      timeout: 30000,
      killSignal: "SIGKILL",
    });
    if (tar.status !== 0 || tar.error) throw Error("Snapshot failed");
    return tar.stdout;
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
}
export function capacity(dir: string) {
  const disk = statfsSync(dir),
    free = disk.bavail * disk.bsize;
  if (
    free < 10 * 1024 ** 3 ||
    free < Math.min(15 * 1024 ** 3, disk.blocks * disk.bsize * 0.05)
  )
    return false;
  if (process.platform !== "darwin") return freemem() >= 1024 ** 3;
  const read = (name: string) =>
    Number(
      spawnSync("/usr/sbin/sysctl", ["-n", name], { env, encoding: "utf8" })
        .stdout,
    );
  return (
    read("kern.memorystatus_vm_pressure_level") === 1 &&
    read("vm.compressor_bytes_used") <= totalmem() / 4
  );
}
export const imagePattern =
  /^[a-z0-9][a-z0-9._/:-]{0,160}@sha256:[0-9a-f]{64}$/;
export function containerArgs(image: string, name: string) {
  if (!imagePattern.test(image)) throw Error("A pinned image is required");
  return [
    "run",
    "--rm",
    "--pull=never",
    "--name",
    name,
    "--network=none",
    "--read-only",
    "--cap-drop=ALL",
    "--security-opt=no-new-privileges",
    "--user=65534:65534",
    "--pids-limit=96",
    "--cpus=1",
    "--memory=1g",
    "--memory-swap=1g",
    "--tmpfs=/work:rw,nosuid,nodev,size=256m,mode=1777",
    "--workdir=/work",
    "--entrypoint=/bin/sh",
    "-i",
    image,
    "-ec",
    `tar -xf - && node -e 'if (!require("node:fs").globSync("**/*.test.{js,mjs,cjs}").length) process.exit(2)' && node --test '**/*.test.{js,mjs,cjs}'`,
  ];
}
function check(
  dir: string,
  sha: string,
  profile: string,
  lease: string,
  alive: () => boolean,
): Result {
  const start = Date.now();
  if (profile !== "syntax") {
    const name = "app-kit-" + lease;
    const input = testArchive(dir, sha);
    if (!alive()) return { code: "canceled", files: 0, exit: null };
    const out = spawnSync("docker", containerArgs(profile, name), {
      input,
      env,
      timeout: 120000,
      killSignal: "SIGKILL",
      stdio: ["pipe", "ignore", "ignore"],
    });
    if (out.error || out.signal)
      spawnSync("docker", ["rm", "-f", name], {
        env,
        timeout: 10000,
        stdio: "ignore",
      });
    const code =
      (out.error as NodeJS.ErrnoException | undefined)?.code === "ETIMEDOUT"
        ? "timeout"
        : out.status === 0
          ? "clean"
          : out.status === 1
            ? "tests"
            : "sandbox";
    return { code, files: 0, exit: out.status };
  }
  // Parse tracked regular JS blobs over stdin. Never load or execute the files.
  const entries = git(dir, ["ls-tree", "-rz", "-l", sha])
    .toString()
    .split("\0");
  let files = 0;
  for (const entry of entries) {
    const match =
      /^100(?:644|755) blob ([a-f0-9]{40}) +([0-9]+)\t[\s\S]*\.(mjs|cjs|js)$/.exec(
        entry,
      );
    if (!match) continue;
    if (!alive()) return { code: "canceled", files, exit: null };
    if (
      Date.now() - start > 100000 ||
      files >= 500 ||
      Number(match[2]) > 2 * 1024 ** 2
    )
      return { code: "capacity", files, exit: null };
    const input = git(dir, ["cat-file", "blob", match[1]]);
    const args = ["--max-old-space-size=128", "--check"];
    if (match[3] !== "js")
      args.push("--input-type=" + (match[3] === "mjs" ? "module" : "commonjs"));
    const parse = (flags: string[]) =>
      spawnSync(process.execPath, flags.concat("-"), {
        input,
        env,
        timeout: 5000,
        killSignal: "SIGKILL",
        stdio: ["pipe", "ignore", "ignore"],
      });
    let out = parse(args);
    if (match[3] === "js" && out.status === 1)
      out = parse([...args, "--input-type=module"]);
    files++;
    if (out.status !== 0)
      return {
        code: out.status === 1 ? "syntax" : "timeout",
        files,
        exit: out.status,
      };
  }
  return files
    ? { code: "clean", files, exit: 0 }
    : { code: "source", files, exit: null };
}
export async function work(
  queue: Queue,
  dir: string,
  token?: () => Promise<string>,
) {
  if (!capacity(dir)) return "held";
  const job = queue.claim();
  if (!job) return "idle";
  const alive = () =>
    queue.get(job.id)?.lease === job.lease && Date.now() < job.expires!;
  let result: Result;
  try {
    if (token) {
      const credential = Buffer.from(
        "x-access-token:" + (await token()),
      ).toString("base64");
      git(
        dir,
        [
          "fetch",
          "--no-tags",
          "--depth=1",
          `https://github.com/${queue.project.repo}.git`,
          job.sha,
        ],
        {
          GIT_CONFIG_COUNT: "1",
          GIT_CONFIG_KEY_0: "http.https://github.com/.extraheader",
          GIT_CONFIG_VALUE_0: "Authorization: Basic " + credential,
        },
      );
    }
    if (
      git(dir, ["rev-parse", "--verify", job.sha + "^{commit}"])
        .toString()
        .trim() !== job.sha
    )
      throw Error("Wrong revision");
    result = check(dir, job.sha, queue.project.profile, job.lease!, alive);
  } catch {
    result = { code: "source", files: 0, exit: null };
  }
  return queue.finish(job, result) ? queue.get(job.id)!.status : "discarded";
}
