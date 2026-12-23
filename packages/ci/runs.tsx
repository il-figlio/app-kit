import { useState, useRef, Fragment } from "react";
import {
  latest,
  available,
  type Run,
  type Workspace,
  type Action,
} from "./model.ts";
import { Icon, Tag, Stats, Title, time, percent, money } from "./ui.tsx";
export type Screen = {
  state: Workspace;
  send: (action: Action) => void;
  href: (route: string) => string;
};
const duration = (r: Run) => (r.host === null ? "—" : time(r.sec));
const age = (r: Run) =>
  r.age >= 60
    ? `${Math.floor(r.age / 60)}h ago`
    : r.age
      ? `${r.age}m ago`
      : "Just now";
const quantile = (a: number[], p = 0.5) =>
  a.length ? time(a.sort((x, y) => x - y)[Math.ceil(a.length * p) - 1]) : "—";
const statuses = ["Failed", "Running", "Queued", "Passed", "Canceled"] as const;
export function Runs({
  state: s,
  send,
  href,
  scope,
  select,
}: { scope: string; select: (name: string) => void } & Screen) {
  const [query, q] = useState(""),
    [filter, f] = useState("All"),
    [offset, page] = useState(0),
    [hint, hover] = useState("");
  const dialog = useRef<HTMLDialogElement>(null),
    [repo, choose] = useState(""),
    [existing, setExisting] = useState(false);
  const match = latest(s, repo);
  const base = s.runs.filter(
    (r) =>
      (!scope || scope === r.repo) &&
      [
        r.repo,
        r.title,
        r.branch,
        r.sha,
        "#" + r.id,
        r.host === null ? "" : s.hosts[r.host].name,
      ]
        .join(" ")
        .toLowerCase()
        .includes(query.toLowerCase().trim()),
  );
  const rows = base.filter((r) => filter === "All" || r.state === filter),
    done = rows.filter((r) => ["Passed", "Failed"].includes(r.state)),
    waits = rows.filter((r) => r.host !== null).map((r) => r.wait),
    max = Math.max(1, ...rows.map((r) => Math.ceil(r.sec / 60)));
  const options = s.repos.map((r) => <option key={r.name}>{r.name}</option>);
  return (
    <>
      <Title
        title="Workflow runs"
        sub="Last 24 hours · Self-hosted Linux · Open a failed run to investigate."
      >
        <select
          aria-label="Repository"
          value={scope}
          onChange={(e) => {
            select(e.target.value);
            f("All");
            page(0);
          }}
        >
          <option value="">All repositories</option>
          {options}
        </select>
        <button
          className="primary"
          onClick={() => {
            choose(scope || s.repos[0].name);
            setExisting(false);
            dialog.current?.showModal();
          }}
        >
          <Icon name="plus" />
          Run workflow
        </button>
      </Title>
      {!!rows.length && (
        <div className="panel summary">
          <Stats
            values={{
              Runs: rows.length,
              "Pass rate · finished": percent(
                done.filter((r) => r.state === "Passed").length,
                done.length,
              ),
              "Median run time": quantile(done.map((r) => r.sec)),
              "Queue · p50 / p95": waits.length
                ? `${quantile(waits)} / ${quantile(waits, 0.95)}`
                : "—",
            }}
          />
          <div className="hist">
            <div className="chartinfo">
              <span>{hint || `Duration · 0 to ${max} min`}</span>
              <div className="legend">
                {statuses
                  .filter((k) => rows.some((r) => r.state === k))
                  .map((k) => (
                    <span key={k} className={k}>
                      <i className="dot" />
                      {k}
                    </span>
                  ))}
              </div>
            </div>
            <div className="ci-chart">
              {rows
                .slice(0, 60)
                .reverse()
                .map((r) => {
                  const text = `#${r.id} · ${r.state} · ${duration(r)}`;
                  return (
                    <button
                      key={r.id}
                      aria-label={text}
                      onFocus={() => hover(text)}
                      onBlur={() => hover("")}
                      onMouseEnter={() => hover(text)}
                      onMouseLeave={() => hover("")}
                      className={r.state}
                      onClick={() => (location.hash = href("run/" + r.id))}
                    >
                      <i
                        style={{
                          height: Math.max(4, (r.sec / max / 60) * 100) + "%",
                        }}
                      />
                    </button>
                  );
                })}
            </div>
            <div className="axis">
              <span>{age(rows[Math.min(59, rows.length - 1)])}</span>
              <span>Newest →</span>
            </div>
          </div>
        </div>
      )}
      <div className="filters">
        <div className="tabs">
          {["All", ...statuses]
            .filter(
              (k) =>
                k !== "Canceled" ||
                filter === k ||
                base.some((r) => r.state === k),
            )
            .map((k) => (
              <button
                key={k}
                aria-pressed={k === filter}
                onClick={() => {
                  f(k);
                  page(0);
                }}
              >
                {k}
                <b>
                  {k === "All"
                    ? base.length
                    : base.filter((r) => r.state === k).length}
                </b>
              </button>
            ))}
        </div>
        <label className="search">
          <Icon name="search" />
          <input
            type="search"
            aria-label="Search runs"
            placeholder="Search run, branch or commit"
            value={query}
            onChange={(e) => {
              q(e.target.value);
              page(0);
            }}
          />
        </label>
      </div>
      <div className="panel">
        {rows.length ? (
          <>
            <div className="grid cols">
              <span>Workflow</span>
              <span>Repository</span>
              <span>Runner</span>
              <span>Status</span>
              <span className="end">Duration</span>
              <span />
            </div>
            {rows.slice(offset, offset + 8).map((r) => (
              <button
                key={r.id}
                className="grid run"
                onClick={() => (location.hash = href("run/" + r.id))}
              >
                <span className="clip">
                  <strong>{r.title}</strong>
                  <small>
                    #{r.id} · <Icon name="branch" /> {r.branch} · {r.sha}
                  </small>
                </span>
                <span className="clip">
                  {r.repo}
                  <small>{age(r)}</small>
                </span>
                <span>
                  {r.host === null ? "Unassigned" : s.hosts[r.host].name}
                  <small>{time(r.wait)} in queue</small>
                </span>
                <Tag state={r.state} />
                <span className="end">{duration(r)}</span>
                <Icon name="next" />
              </button>
            ))}
            <div className="pager">
              {offset + 1}–{Math.min(offset + 8, rows.length)} of {rows.length}{" "}
              runs
              <div className="flex">
                <button disabled={!offset} onClick={() => page(offset - 8)}>
                  Previous
                </button>
                <button
                  disabled={offset + 8 >= rows.length}
                  onClick={() => page(offset + 8)}
                >
                  Next
                </button>
              </div>
            </div>
          </>
        ) : (
          <div className="empty">
            No matching runs
            <button
              onClick={() => {
                q("");
                select("");
                f("All");
                page(0);
              }}
            >
              Clear filters
            </button>
          </div>
        )}
      </div>
      <dialog ref={dialog} aria-label="Run workflow">
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            dialog.current?.close();
            if (existing && match) location.hash = href("run/" + match.id);
            else send({ type: "push", name: repo });
          }}
        >
          <h2>Run workflow</h2>
          <p>Simulate a trusted push. No live compute or provider charges.</p>
          <label>
            Repository
            <select value={repo} onChange={(e) => choose(e.target.value)}>
              {options}
            </select>
          </label>
          <label>
            Revision
            <select
              value={existing ? "existing" : "new"}
              onChange={(e) => setExisting(e.target.value === "existing")}
            >
              <option value="new">New demo commit on main</option>
              <option value="existing">Latest main commit</option>
            </select>
          </label>
          {existing && match ? (
            <p>
              Matching run #{match.id} · {match.state}. Reuse this result for{" "}
              {match.sha}.
            </p>
          ) : (
            <p>
              {s.hosts.some((_, i) => available(s, i))
                ? "A runner is available."
                : "All runners are busy or held. This run will wait."}
            </p>
          )}
          <div className="ci-actions">
            <button type="button" onClick={() => dialog.current?.close()}>
              Cancel
            </button>
            <button className="primary">
              {existing ? "Open existing run" : "Queue run"}
            </button>
          </div>
        </form>
      </dialog>
    </>
  );
}
export function Detail({
  state: s,
  send,
  href,
  run: r,
}: Screen & { run: Run }) {
  const retry = s.runs.find((x) => x.parent === r.id),
    failed = r.state === "Failed",
    active = ["Queued", "Running"].includes(r.state),
    host = r.host === null ? "Unassigned" : s.hosts[r.host].name,
    github = s.repos.find((x) => x.name === r.repo)?.github;
  function report() {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(
      new Blob(
        [
          JSON.stringify(
            {
              simulation: true,
              releaseApproved: false,
              profile: "Linux x64 · Chrome",
              run: r,
              runner: host,
            },
            null,
            2,
          ),
        ],
        { type: "application/json" },
      ),
    );
    a.download = `demo-run-${r.id}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1500);
  }
  return (
    <>
      <a className="back" href={href("runs")}>
        ← Workflow runs
      </a>
      <Title
        title={r.title}
        sub={`${r.repo} · #${r.id} · Attempt ${r.attempt} · ${r.branch} @ ${r.sha}`}
      >
        <Tag state={r.state} />
      </Title>
      <div className="ci-split">
        <div className="stack">
          <div className="panel pad stack">
            <h2>
              {failed
                ? r.infra
                  ? "Browser worker disconnected"
                  : "Access check failed"
                : r.state}
            </h2>
            <p>
              {failed
                ? r.infra
                  ? "Retry this revision on a fresh worker."
                  : "A revoked session was accepted. Fix the handler before retrying."
                : r.state === "Queued"
                  ? "Waiting for capacity. The oldest queued job starts first."
                  : r.state === "Running"
                    ? "Finish the demo to see the result."
                    : r.state === "Passed"
                      ? "All checks passed. This does not approve a release."
                      : "Stopped before verification finished."}
            </p>
            <div className="ci-actions">
              {retry ? (
                <a href={href("run/" + retry.id)}>View retry #{retry.id} →</a>
              ) : active ? (
                <>
                  {r.state === "Running" ? (
                    <button
                      className="primary"
                      onClick={() => send({ type: "finish", id: r.id })}
                    >
                      Finish demo run
                    </button>
                  ) : (
                    <a href={href("runners")}>Check runners</a>
                  )}
                  <button onClick={() => send({ type: "cancel", id: r.id })}>
                    Cancel run
                  </button>
                </>
              ) : r.state === "Passed" ? (
                <button onClick={report}>Download report</button>
              ) : (
                <button
                  className="primary"
                  onClick={() => send({ type: "retry", id: r.id })}
                >
                  Retry workflow
                </button>
              )}
              {r.parent && (
                <a href={href("run/" + r.parent)}>Previous attempt</a>
              )}
            </div>
          </div>
          <div className="panel">
            {[
              "Checkout",
              "Install dependencies",
              "Type check & build",
              "Browser tests",
            ].map((name, i) => {
              const status =
                r.state === "Running"
                  ? i < 2
                    ? "Passed"
                    : i === 2
                      ? "Running"
                      : "Queued"
                  : failed && i < 3
                    ? "Passed"
                    : r.state;
              return (
                <div key={name} className="line">
                  <details open={status === "Failed"}>
                    <summary>{name}</summary>
                    <pre>
                      {
                        [
                          "git checkout " + r.sha,
                          "npm ci",
                          "npm run build",
                          "node --test tests/browser.mjs",
                        ][i]
                      }
                      {"\n"}
                      {status === "Failed"
                        ? r.infra
                          ? "Worker connection closed · Exit 1"
                          : "Expected 401 · Received 200"
                        : status}
                    </pre>
                  </details>
                  <Tag state={status} />
                </div>
              );
            })}
          </div>
        </div>
        <aside className="stack">
          <div className="panel pad stack">
            <h2>Run details</h2>
            <dl>
              {Object.entries({
                Runner: host,
                Profile: "Linux x64 · Chrome",
                Queue: time(r.wait),
                Execution: duration(r),
                "Est. compute": money(r.sec * 0.0005),
                Source: github ? "GitHub App · demo" : "Local Git",
                ...(github ? { "GitHub check": r.state } : {}),
              }).map(([k, v]) => (
                <Fragment key={k}>
                  <dt>{k}</dt>
                  <dd>{v}</dd>
                </Fragment>
              ))}
            </dl>
          </div>
          <div className="panel pad">
            <h2>Review bot</h2>
            <p>
              {active
                ? "Waiting for checks."
                : failed
                  ? r.infra
                    ? "Infrastructure failure."
                    : "Access policy finding."
                  : "No findings recorded."}{" "}
              Advisory only. The workflow decides CI status.
            </p>
          </div>
        </aside>
      </div>
    </>
  );
}
