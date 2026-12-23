import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";

export type Result = {
  code:
    | "clean"
    | "syntax"
    | "tests"
    | "xcode"
    | "source"
    | "timeout"
    | "capacity"
    | "sandbox"
    | "expired"
    | "canceled";
  files: number;
  exit: number | null;
};
export type Job = {
  id: number;
  sha: string;
  attempt: number;
  created: number;
  started: number | null;
  finished: number | null;
  status: "queued" | "running" | "passed" | "failed" | "canceled";
  lease: string | null;
  expires: number | null;
  result: string | null;
  advice: string | null;
  reported: number;
  retryAt: number;
};
export type Project = { repo: string; source: string; profile: string };
export const validSha = (value: unknown): value is string =>
  typeof value === "string" &&
  /^[0-9a-f]{40}$/.test(value) &&
  !/^0+$/.test(value);
export const leaseMs = 300_000;

function history(db: DatabaseSync) {
  return db
    .prepare(
      "SELECT id,sha,attempt,status,created,started,finished,result,advice,reported,retryAt FROM ci_jobs ORDER BY id DESC LIMIT 100",
    )
    .all() as Omit<Job, "lease" | "expires">[];
}
export function monitor(file: string, team: string) {
  return {
    team,
    snapshot: () => {
      try {
        using db = new DatabaseSync(file, { readOnly: true, timeout: 1000 });
        const project: Project = JSON.parse(
          String(
            db.prepare("SELECT config FROM ci_project WHERE id=1").get()
              ?.config,
          ),
        );
        return {
          repo: project.repo,
          profile: project.profile,
          github: project.source.startsWith("github:"),
          jobs: history(db).map((job) => ({
            ...job,
            result: job.result ? (JSON.parse(job.result) as Result) : null,
          })),
        };
      } catch {
        return null;
      }
    },
  };
}

// One database per trusted source and check profile. A worker cannot pick up
// another installation's jobs after a configuration change.
export function openQueue(file: string, project: Project, now = Date.now) {
  const db = new DatabaseSync(file, { timeout: 5000 });
  db.exec(`PRAGMA journal_mode=WAL;
 CREATE TABLE IF NOT EXISTS ci_project(id INTEGER PRIMARY KEY CHECK(id=1),config TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS ci_jobs(
 id INTEGER PRIMARY KEY,sha TEXT NOT NULL,attempt INTEGER NOT NULL,created INTEGER NOT NULL,
 started INTEGER,finished INTEGER,status TEXT NOT NULL,lease TEXT,expires INTEGER,result TEXT,advice TEXT,
 reported INTEGER NOT NULL DEFAULT 0,UNIQUE(sha,attempt));
 CREATE UNIQUE INDEX IF NOT EXISTS ci_single_worker ON ci_jobs(status) WHERE status='running';
 CREATE INDEX IF NOT EXISTS ci_waiting ON ci_jobs(status,id);`);
  db.exec("BEGIN IMMEDIATE");
  try {
    if (
      !db
        .prepare(
          "SELECT 1 FROM pragma_table_info('ci_jobs') WHERE name='retryAt'",
        )
        .get()
    )
      db.exec(
        "ALTER TABLE ci_jobs ADD COLUMN retryAt INTEGER NOT NULL DEFAULT 0",
      );
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    db.close();
    throw error;
  }
  const config = JSON.stringify({
    repo: project.repo,
    source: project.source,
    profile: project.profile,
  });
  db.prepare("INSERT OR IGNORE INTO ci_project VALUES(1,?)").run(config);
  if (db.prepare("SELECT config FROM ci_project").get()?.config !== config) {
    db.close();
    throw Error("Queue configuration mismatch");
  }
  function get(id: number) {
    return db.prepare("SELECT * FROM ci_jobs WHERE id=?").get(id) as
      Job | undefined;
  }
  function enqueue(sha: string) {
    if (!validSha(sha)) throw Error("Full commit required");
    db.prepare(
      "INSERT OR IGNORE INTO ci_jobs(sha,attempt,created,status) VALUES(?,1,?,'queued')",
    ).run(sha, now());
    return db
      .prepare(
        "SELECT * FROM ci_jobs WHERE sha=? ORDER BY attempt DESC LIMIT 1",
      )
      .get(sha) as Job;
  }
  function retry(id: number) {
    return db
      .prepare(
        `INSERT OR IGNORE INTO ci_jobs(sha,attempt,created,status)
 SELECT sha,attempt+1,?,'queued' FROM ci_jobs WHERE id=? AND status IN ('failed','canceled') RETURNING *`,
      )
      .get(now(), id) as Job | undefined;
  }
  function cancel(id: number) {
    return !!db
      .prepare(
        `UPDATE ci_jobs SET status='canceled',finished=?,lease=NULL,expires=NULL,result=? WHERE id=? AND status IN ('running','queued')`,
      )
      .run(
        now(),
        JSON.stringify({ code: "canceled", files: 0, exit: null }),
        id,
      ).changes;
  }
  function claim(duration = leaseMs) {
    const t = now();
    db.prepare(
      `UPDATE ci_jobs SET status='failed',finished=?,lease=NULL,expires=NULL,result=? WHERE status='running' AND expires<=?`,
    ).run(t, JSON.stringify({ code: "expired", files: 0, exit: null }), t);
    return db
      .prepare(
        `UPDATE ci_jobs SET status='running',started=?,lease=?,expires=?
 WHERE id=(SELECT id FROM ci_jobs WHERE status='queued' ORDER BY id LIMIT 1)
 AND NOT EXISTS(SELECT 1 FROM ci_jobs WHERE status='running') RETURNING *`,
      )
      .get(t, randomUUID(), t + duration) as Job | undefined;
  }
  function finish(job: Job, result: Result) {
    const t = now();
    return !!db
      .prepare(
        `UPDATE ci_jobs SET status=?,finished=?,lease=NULL,expires=NULL,result=? WHERE id=? AND status='running' AND lease=? AND expires>?`,
      )
      .run(
        result.code === "clean" ? "passed" : "failed",
        t,
        JSON.stringify(result),
        job.id,
        job.lease,
        t,
      ).changes;
  }
  function pending() {
    return db
      .prepare(
        "SELECT * FROM ci_jobs WHERE finished IS NOT NULL AND reported=0 AND retryAt<=? ORDER BY max(retryAt,finished),id LIMIT 1",
      )
      .get(now()) as Job | undefined;
  }
  function deferReport(id: number) {
    db.prepare("UPDATE ci_jobs SET retryAt=? WHERE id=? AND reported=0").run(
      now() + 60000,
      id,
    );
  }
  function recordAdvice(id: number, text: string) {
    db.prepare(
      "UPDATE ci_jobs SET advice=? WHERE id=? AND status='failed' AND advice IS NULL",
    ).run(text, id);
  }
  function reported(id: number) {
    db.prepare(
      "UPDATE ci_jobs SET reported=1,retryAt=0 WHERE id=? AND finished IS NOT NULL",
    ).run(id);
  }
  return {
    project,
    get,
    enqueue,
    retry,
    cancel,
    claim,
    finish,
    pending,
    deferReport,
    reported,
    recordAdvice,
    history: () => history(db),
    close: () => db.close(),
  };
}
export type Queue = ReturnType<typeof openQueue>;
