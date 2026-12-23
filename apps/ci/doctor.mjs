import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { capacity, containerArgs } from "../../packages/ci/worker.ts";
if (!capacity("."))
  throw Error("Insufficient free memory or disk space on runner");
const archive = spawnSync("tar", [
  "-C",
  "apps/ci",
  "-cf",
  "-",
  "--transform=s/fixture/test/",
  "isolation.fixture.mjs",
]);
if (archive.status !== 0) throw Error("Could not package isolation checks");
const name = "app-kit-doctor-" + randomUUID();
const result = spawnSync(
  "docker",
  containerArgs(process.env.KIT_CI_IMAGE, name),
  {
    env: {
      PATH: process.env.PATH,
      HOME: "/nonexistent",
      TRIAL_CANARY: "synthetic",
    },
    input: archive.stdout,
    stdio: ["pipe", "inherit", "inherit"],
    timeout: 30000,
    killSignal: "SIGKILL",
  },
);
if (result.error || result.signal)
  spawnSync("docker", ["rm", "-f", name], { timeout: 10000, stdio: "ignore" });
if (result.status !== 0)
  throw Error(
    "Isolation check failed. Check Docker, cgroup v2 and the pinned image.",
  );
console.log("Runner isolation verified.");
