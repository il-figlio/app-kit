import { sign, verify, type KeyObject } from "node:crypto";
import type { Queue, Result } from "./queue.ts";

export function evidence(queue: Queue, id: number, key: KeyObject) {
  const job = queue.get(id);
  if (!job?.result || key.asymmetricKeyType !== "ed25519")
    throw Error("Finished job and Ed25519 key required");
  const payload = JSON.stringify({
    version: 1,
    repo: queue.project.repo,
    profile: queue.project.profile,
    revision: job.sha,
    id,
    attempt: job.attempt,
    status: job.status,
    created: job.created,
    started: job.started,
    finished: job.finished,
    result: JSON.parse(job.result),
    releaseApproved: false,
  });
  return {
    payload,
    signature: sign(null, Buffer.from(payload), key).toString("base64"),
  };
}
export function authentic(
  report: ReturnType<typeof evidence>,
  trusted: KeyObject,
) {
  return (
    trusted.asymmetricKeyType === "ed25519" &&
    verify(
      null,
      Buffer.from(report.payload),
      trusted,
      Buffer.from(report.signature, "base64"),
    )
  );
}
export async function diagnose(
  queue: Queue,
  id: number,
  model: string,
  key: string,
  request = fetch,
) {
  const job = queue.get(id);
  if (job?.status !== "failed" || !job.result || !key || !model)
    throw Error("Failed job and model required");
  if (job.advice) return;
  const { code, files, exit }: Result = JSON.parse(job.result);
  const response = await request(
    "https://openrouter.ai/api/v1/chat/completions",
    {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(15000),
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model,
        max_tokens: 150,
        messages: [
          {
            role: "user",
            content: `Suggest one safe diagnostic step for this CI failure. You only have the failure class, file count and exit code. Do not infer source details or recommend a release. ${JSON.stringify({ code, files, exit })}`,
          },
        ],
      }),
    },
  );
  if (!response.ok) throw Error("Diagnosis unavailable");
  const advice = (await response.json()).choices?.[0]?.message?.content;
  if (typeof advice !== "string" || !advice.trim())
    throw Error("Diagnosis unavailable");
  queue.recordAdvice(id, advice.trim().slice(0, 800));
}
