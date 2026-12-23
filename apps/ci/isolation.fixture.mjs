import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync, writeFileSync } from "node:fs";
import { networkInterfaces } from "node:os";

test("worker boundary", () => {
  assert.equal(process.getuid(), 65534);
  assert.equal(process.cwd(), "/work");
  assert.deepEqual(Object.keys(networkInterfaces()), ["lo"]);
  for (const path of ["/var/run/docker.sock", "/work/.git"])
    assert.equal(existsSync(path), false);
  for (const name of [
    "TRIAL_CANARY",
    "KIT_CI_HOME",
    "KIT_CI_CHECKOUT",
    "SSH_AUTH_SOCK",
    "GH_TOKEN",
    "OPENROUTER_API_KEY",
  ])
    assert(!(name in process.env));
  const read = (path) => readFileSync(path, "utf8").trim();
  assert.match(read("/proc/self/status"), /^CapEff:\s+0+$/m);
  assert.match(read("/proc/self/status"), /^NoNewPrivs:\s+1$/m);
  assert.match(read("/proc/mounts"), /^\S+ \/ \S+ ro,/m);
  assert.match(read("/proc/mounts"), /^\S+ \/work tmpfs rw,/m);
  assert.equal(read("/sys/fs/cgroup/memory.max"), "1073741824");
  assert.equal(read("/sys/fs/cgroup/pids.max"), "96");
  const [quota, period] = read("/sys/fs/cgroup/cpu.max").split(" ").map(Number);
  assert.equal(quota / period, 1);
  assert(!existsSync("/work/previous-run"));
  writeFileSync("/work/previous-run", "trial");
});
