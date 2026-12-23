import { createServer, type IncomingMessage } from "node:http";
import { DatabaseSync } from "node:sqlite";
import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import type { monitor } from "../../packages/ci/queue.ts";

const token = () => randomBytes(32).toString("hex");
const digest = (s: string) => createHash("sha256").update(s).digest("hex");
const day = 86400000;
class Failure extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}
async function payload(req: IncomingMessage) {
  if (
    req.headers["content-type"]?.split(";")[0].trim().toLowerCase() !==
    "application/json"
  )
    throw new Failure(415, "JSON required");
  let data = "";
  req.setEncoding("utf8");
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    data += chunk;
    if (data.length > 4096) throw new Failure(413, "Request too large");
  }
  try {
    const body = JSON.parse(data);
    if (body && typeof body === "object" && !Array.isArray(body))
      return body as Record<string, unknown>;
  } catch {}
  throw new Failure(400, "Invalid request");
}

export function createApp(
  file: string,
  adminKey: string,
  now = Date.now,
  ci?: ReturnType<typeof monitor>,
) {
  if (!adminKey) throw Error("Local admin key required");
  if (process.env.NODE_ENV === "production")
    throw Error("Local demo sign-in cannot run in production");
  const db = new DatabaseSync(file);
  db.exec(`PRAGMA foreign_keys=ON;
  CREATE TABLE IF NOT EXISTS members(id INTEGER PRIMARY KEY,team TEXT NOT NULL,email TEXT NOT NULL,role TEXT NOT NULL DEFAULT 'Member',active INTEGER NOT NULL DEFAULT 1, UNIQUE(team,email));
  CREATE TABLE IF NOT EXISTS sessions(hash TEXT PRIMARY KEY,member INTEGER REFERENCES members,expires INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS invites(id INTEGER PRIMARY KEY,team TEXT NOT NULL,email TEXT NOT NULL,hash TEXT UNIQUE NOT NULL,expires INTEGER NOT NULL,state TEXT DEFAULT 'Pending');
  CREATE TABLE IF NOT EXISTS events(id INTEGER PRIMARY KEY,team TEXT NOT NULL,actor TEXT NOT NULL,action TEXT NOT NULL,subject TEXT NOT NULL,at INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS event_team ON events(team,id);
  CREATE INDEX IF NOT EXISTS invite_team ON invites(team,id);
  CREATE INDEX IF NOT EXISTS pending_email ON invites(team,email) WHERE state='Pending';
  CREATE INDEX IF NOT EXISTS session_member ON sessions(member);
  INSERT OR IGNORE INTO members(team,email,role) VALUES('Studio','alex@example.test','Admin'),('Garden','nora@example.test','Admin');`);
  const assets = new Map([
    ["/", ["apps/admin/index.html", "text/html"]],
    ["/main.js", ["dist/main.js", "text/javascript"]],
    ["/main.css", ["dist/main.css", "text/css"]],
  ]);
  const server = createServer(async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    );
    const json = (status: number, value: unknown) => {
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(value));
    };
    try {
      const host = `127.0.0.1:${req.socket.localPort}`;
      if (
        req.headers.host !== host ||
        (req.headers.origin && req.headers.origin !== `http://${host}`)
      )
        throw new Failure(403, "Local access only");
      const path = req.url ?? "";
      const asset = assets.get(path);
      if (req.method === "GET" && asset) {
        res.setHeader("Content-Type", asset[1] + "; charset=utf-8");
        res.end(readFileSync(asset[0]));
        return;
      }
      const post = req.method === "POST";
      if (post && req.headers.origin !== `http://${host}`)
        throw new Failure(403, "Origin required");
      if (!post && req.method !== "GET")
        throw new Failure(405, "Unsupported method");
      const body = post ? await payload(req) : {};
      const session = digest(
        req.headers.cookie?.match(/(?:^|;\s*)kit=([a-f0-9]{64})(?:;|$)/)?.[1] ??
          "",
      );
      const time = now();
      // No awaits inside the transaction: authorization and mutation share a snapshot.
      db.exec(post ? "BEGIN IMMEDIATE" : "BEGIN");
      let cookie: string | undefined;
      const login = (id: number) => {
        const key = token();
        db.prepare("DELETE FROM sessions WHERE hash=? OR expires<=?").run(
          session,
          time,
        );
        db.prepare("INSERT INTO sessions VALUES(?,?,?)").run(
          digest(key),
          id,
          time + day,
        );
        cookie = key;
      };
      const handle = () => {
        const log = (
          team: string,
          actor: string,
          action: string,
          subject: string,
        ) =>
          db
            .prepare(
              "INSERT INTO events(team,actor,action,subject,at) VALUES(?,?,?,?,?)",
            )
            .run(team, actor, action, subject, time);
        if (post && path === "/v1/demo") {
          if (body.key !== adminKey)
            throw new Failure(403, "Choose the local admin file");
          if (body.team !== "Studio" && body.team !== "Garden")
            throw new Failure(400, "Unknown demo");
          const admin = db
            .prepare(
              "SELECT id,email FROM members WHERE team=? AND role='Admin' AND active=1",
            )
            .get(body.team);
          if (!admin) throw new Failure(403, "Unavailable");
          login(Number(admin.id));
          log(body.team, String(admin.email), "Signed in", String(admin.email));
          return {};
        }
        if (post && path === "/v1/logout") {
          const owner = db
            .prepare(
              "SELECT email,team FROM members JOIN sessions ON member=id WHERE hash=? AND expires>?",
            )
            .get(session, time);
          if (owner)
            log(
              String(owner.team),
              String(owner.email),
              "Signed out",
              String(owner.email),
            );
          db.prepare("DELETE FROM sessions WHERE hash=?").run(session);
          cookie = "";
          return {};
        }
        const email =
          typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
        if (post && path === "/v1/redeem") {
          if (typeof body.code !== "string")
            throw new Failure(400, "Invalid or expired invitation");
          const invite = db
            .prepare(
              "UPDATE invites SET state='Accepted' WHERE hash=? AND email=? AND state='Pending' AND expires>? RETURNING team",
            )
            .get(digest(String(body.code)), email, time);
          if (!invite) throw new Failure(400, "Invalid or expired invitation");
          const team = String(invite.team);
          db.prepare(
            "INSERT OR IGNORE INTO members(team,email) VALUES(?,?)",
          ).run(team, email);
          const user = db
            .prepare(
              "SELECT id FROM members WHERE team=? AND email=? AND active=1 AND role='Member'",
            )
            .get(team, email);
          if (!user) throw new Failure(403, "Account unavailable");
          login(Number(user.id));
          log(team, email, "Accepted invite", email);
          return {};
        }
        const me = db
          .prepare(
            "SELECT id,team,email,role FROM members JOIN sessions ON member=id WHERE hash=? AND expires>? AND active=1",
          )
          .get(session, time);
        if (!me) throw new Failure(401, "Sign in again");
        const expected = req.headers["x-expected-member"];
        if (expected !== undefined && expected !== String(me.id))
          throw new Failure(
            409,
            "Account changed. Check the workspace and try again.",
          );
        const team = String(me.team),
          actor = String(me.email);
        if (!post && path === "/v1/me") return me;
        if (me.role !== "Admin") throw new Failure(403, "Admin required");
        const invalidate = (address: string, reason: string) => {
          const result = db
            .prepare(
              "UPDATE invites SET state='Revoked' WHERE team=? AND email=? AND state='Pending' AND expires>?",
            )
            .run(team, address, time);
          if (result.changes) log(team, actor, reason, address);
        };
        if (!post && path === "/v1/admin")
          return {
            ...(ci?.team === team ? { ci: ci.snapshot() } : {}),
            members: db
              .prepare(
                "SELECT id,email,role,active FROM members WHERE team=? ORDER BY id DESC",
              )
              .all(team),
            invites: db
              .prepare(
                "SELECT id,email,expires,CASE WHEN state='Pending' AND expires<=? THEN 'Expired' ELSE state END AS state FROM invites WHERE team=? ORDER BY id DESC",
              )
              .all(time, team),
            events: db
              .prepare(
                "SELECT id,actor,action,subject,at FROM events WHERE team=? ORDER BY id DESC LIMIT 100",
              )
              .all(team),
          };
        if (post && path === "/v1/invites") {
          if (!/^[a-z0-9._+-]{1,64}@example\.test$/.test(email))
            throw new Failure(400, "Use a fictional @example.test address");
          if (
            db
              .prepare(
                "SELECT id FROM members WHERE team=? AND email=? AND (active=0 OR role='Admin')",
              )
              .get(team, email)
          )
            throw new Failure(
              409,
              "Restore suspended members first. Admin accounts cannot use invites.",
            );
          invalidate(email, "Revoked invite on replacement");
          const code = token();
          db.prepare(
            "INSERT INTO invites(team,email,hash,expires) VALUES(?,?,?,?)",
          ).run(team, email, digest(code), time + 7 * day);
          log(team, actor, "Issued invite", email);
          return { code };
        }
        if (post && path === "/v1/revoke" && Number.isSafeInteger(body.id)) {
          const row = db
            .prepare(
              "UPDATE invites SET state='Revoked' WHERE team=? AND id=? AND state='Pending' AND expires>? RETURNING email",
            )
            .get(team, Number(body.id), time);
          if (!row) throw new Failure(404, "No pending invite");
          log(team, actor, "Revoked invite", String(row.email));
          return {};
        }
        if (
          post &&
          path === "/v1/access" &&
          Number.isSafeInteger(body.id) &&
          typeof body.active === "boolean"
        ) {
          const id = Number(body.id);
          if (id === me.id) throw new Failure(403, "Cannot suspend yourself");
          const row = db
            .prepare(
              "UPDATE members SET active=? WHERE team=? AND id=? AND role='Member' AND active<>? RETURNING email",
            )
            .get(+body.active, team, id, +body.active);
          if (!row)
            throw new Failure(409, "Member unavailable or already updated");
          if (!body.active) {
            db.prepare("DELETE FROM sessions WHERE member=?").run(id);
            invalidate(String(row.email), "Revoked invite on suspension");
          }
          log(
            team,
            actor,
            body.active ? "Restored access" : "Suspended access",
            String(row.email),
          );
          return {};
        }
        throw new Failure(404, "Unknown operation");
      };
      const result = handle();
      db.exec("COMMIT");
      if (cookie !== undefined)
        res.setHeader(
          "Set-Cookie",
          `kit=${cookie}; HttpOnly; SameSite=Strict; Path=/v1; Max-Age=${cookie ? 86400 : 0}`,
        );
      json(200, result);
    } catch (e) {
      if (db.isTransaction) db.exec("ROLLBACK");
      // An incomplete request must not share its socket with the next one.
      if (e instanceof Failure && e.status === 413) {
        res.setHeader("Connection", "close");
        req.resume();
      }
      if (e instanceof Failure) json(e.status, { error: e.message });
      else {
        const path = req.url ?? "";
        const known =
          assets.has(path) ||
          /^\/v1\/(demo|logout|redeem|me|admin|invites|revoke|access)$/.test(
            path,
          );
        // Exception text, arbitrary URLs and request data can contain credentials.
        const code = e instanceof Error && "code" in e ? e.code : undefined;
        console.error("Local service error", {
          method: req.method,
          route: known ? path : "unknown",
          ...(typeof code === "string" &&
          ["ENOENT", "EACCES", "ENOSPC", "EIO", "ERR_SQLITE_ERROR"].includes(
            code,
          )
            ? { code }
            : {}),
          kind:
            e instanceof TypeError
              ? "TypeError"
              : e instanceof RangeError
                ? "RangeError"
                : e instanceof Error
                  ? "Error"
                  : "unknown",
        });
        json(500, { error: "Local service error" });
      }
    }
  });
  server.on("close", () => {
    db.close();
  });
  return server;
}
