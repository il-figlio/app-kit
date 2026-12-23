import { mkdirSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { createApp } from "./server.ts";
import { monitor } from "../../packages/ci/queue.ts";
process.umask(0o077);
mkdirSync(".data", { recursive: true });
const file = ".data/admin.key";
if (!existsSync(file))
  writeFileSync(file, randomBytes(32).toString("hex"), {
    flag: "wx",
    mode: 0o600,
  });
const { KIT_CI_MONITOR, KIT_CI_TEAM } = process.env;
if (KIT_CI_MONITOR && !["Studio", "Garden"].includes(KIT_CI_TEAM ?? ""))
  throw Error("Choose KIT_CI_TEAM for the local monitor");
createApp(
  ".data/kit.sqlite",
  readFileSync(file, "utf8"),
  Date.now,
  KIT_CI_MONITOR ? monitor(KIT_CI_MONITOR, KIT_CI_TEAM!) : undefined,
).listen(4178, "127.0.0.1", () =>
  console.log("App Kit local demo: http://127.0.0.1:4178"),
);
