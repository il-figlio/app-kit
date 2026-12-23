import { createHmac, sign, timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";
import { validSha, type Job, type Queue } from "./queue.ts";

export type Installation = {
  repo: string;
  repositoryId: number;
  installationId: number;
};
export function webhook(queue: Queue, app: Installation, secret: string) {
  if (!secret) throw Error("Webhook secret required");
  return createServer(async (req, res) => {
    const end = (code: number) => {
      res.writeHead(code);
      res.end();
    };
    if (req.method !== "POST" || req.url !== "/github") return end(404);
    try {
      const parts: Buffer[] = [];
      let size = 0;
      const limit = 2 * 1024 * 1024;
      for await (const chunk of req.iterator({ destroyOnReturn: false })) {
        size += chunk.length;
        if (size > limit) break;
        parts.push(chunk);
      }
      if (size > limit) {
        res.setHeader("Connection", "close");
        // Resume after the iterator releases the stream. Bound the drain time.
        const deadline = setTimeout(() => end(413), 1000);
        req.once("end", () => {
          clearTimeout(deadline);
          if (!res.writableEnded) end(413);
        });
        req.once("close", () => clearTimeout(deadline));
        req.resume();
        return;
      }
      const raw = Buffer.concat(parts),
        header = req.headers["x-hub-signature-256"];
      const expected = Buffer.from(
        "sha256=" + createHmac("sha256", secret).update(raw).digest("hex"),
      );
      if (
        typeof header !== "string" ||
        Buffer.byteLength(header) !== expected.length ||
        !timingSafeEqual(Buffer.from(header), expected)
      )
        return end(401);
      if (req.headers["x-github-event"] !== "push") return end(204);
      let data;
      try {
        data = JSON.parse(raw.toString("utf8"));
      } catch {
        return end(400);
      }
      if (
        data?.repository?.id !== app.repositoryId ||
        data.repository.full_name !== app.repo ||
        data.installation?.id !== app.installationId
      )
        return end(403);
      if (
        data.ref !== "refs/heads/main" ||
        data.deleted ||
        data.repository.fork !== false
      )
        return end(204);
      if (!validSha(data.after)) return end(400);
      // The signed revision, not the unsigned delivery header, is the idempotency key.
      queue.enqueue(data.after);
      end(202);
    } catch {
      end(503);
    }
  });
}

export function github(
  app: Installation,
  appId: number,
  privateKey: string,
  request = fetch,
) {
  async function api(path: string, bearer: string, body?: object) {
    const response = await request("https://api.github.com" + path, {
      method: body ? "POST" : "GET",
      headers: {
        Authorization: `Bearer ${bearer}`,
        Accept: "application/vnd.github+json",
        "Content-Type": "application/json",
        "User-Agent": "app-kit-ci",
      },
      body: body ? JSON.stringify(body) : undefined,
      redirect: "error",
      signal: AbortSignal.timeout(12000),
    });
    if (!response.ok) throw Error("GitHub request failed");
    return response.json();
  }
  async function token(checks = false) {
    const encode = (value: object) =>
      Buffer.from(JSON.stringify(value)).toString("base64url");
    const now = Math.floor(Date.now() / 1000);
    const input =
      encode({ alg: "RS256", typ: "JWT" }) +
      "." +
      encode({ iat: now - 60, exp: now + 480, iss: String(appId) });
    const jwt =
      input +
      "." +
      sign("RSA-SHA256", Buffer.from(input), privateKey).toString("base64url");
    const data = await api(
      `/app/installations/${app.installationId}/access_tokens`,
      jwt,
      {
        repository_ids: [app.repositoryId],
        permissions: checks ? { checks: "write" } : { contents: "read" },
      },
    );
    if (typeof data.token !== "string" || !data.token)
      throw Error("No installation token");
    return data.token as string;
  }
  async function flush(queue: Queue) {
    const job = queue.pending();
    if (!job) return;
    try {
      await deliver(queue, job);
    } catch (error) {
      queue.deferReport(job.id);
      throw error;
    }
  }
  async function deliver(queue: Queue, job: Job) {
    const auth = await token(true),
      base = `/repos/${app.repo}`,
      name = "App Kit CI",
      external_id = `${job.sha}:${job.attempt}:${queue.project.profile}`;
    const list = await api(
      `${base}/commits/${job.sha}/check-runs?app_id=${appId}&filter=all&per_page=100`,
      auth,
    );
    if (
      !list.check_runs.some(
        (r: { external_id: string }) => r.external_id === external_id,
      )
    ) {
      const result = JSON.parse(job.result!);
      await api(`${base}/check-runs`, auth, {
        name,
        external_id,
        head_sha: job.sha,
        status: "completed",
        conclusion:
          job.status === "passed"
            ? "success"
            : job.status === "canceled"
              ? "cancelled"
              : "failure",
        output: {
          title: `${name} · ${job.status}`,
          summary: `Profile: ${queue.project.profile}. Attempt ${job.attempt}: ${result.code}. Files checked: ${result.files}. No release approval.`,
        },
      });
    }
    queue.reported(job.id);
  }
  return { token, flush };
}
