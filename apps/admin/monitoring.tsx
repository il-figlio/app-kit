import { useEffect, useState } from "react";
import type { Snapshot, Member } from "@app-kit/sdk";
import { Inspector, ResourceTable } from "@app-kit/sdk/ui";

const interval = 15 * 60_000;
export function Metrics({ data }: { data: Snapshot }) {
  const [end, tick] = useState(Date.now);
  useEffect(() => {
    tick(Date.now());
    const timer = setInterval(() => tick(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, [data.events]);
  const buckets = Array.from({ length: 12 }, (_, i) => {
    const until = end - (11 - i) * interval;
    return {
      until,
      events: data.events.filter(
        (e) => e.at > until - interval && e.at <= until,
      ),
    };
  });
  const [selected, inspect] = useState<(typeof buckets)[number]>();
  const peak = Math.max(1, ...buckets.map((b) => b.events.length));
  const events = buckets.flatMap((b) => b.events);
  return (
    <>
      <p>
        Last 3 hours · Based on the latest 100 activity records. Refresh to
        fetch new events.
      </p>
      <div className="stats">
        <div>
          Events<b>{events.length}</b>
        </div>
        <div>
          Actors<b>{new Set(events.map((e) => e.actor)).size}</b>
        </div>
        <div>
          Sign-ins<b>{events.filter((e) => e.action === "Signed in").length}</b>
        </div>
      </div>
      <h3>Events per 15 minutes</h3>
      <div className="chart">
        {buckets.map(({ until, events }, i) => (
          <button
            key={i}
            disabled={!events.length}
            aria-label={`${events.length} events ending ${new Date(until).toLocaleTimeString()}`}
            onClick={() => inspect({ until, events })}
          >
            {events.length}
            <svg
              viewBox="0 0 20 100"
              preserveAspectRatio="none"
              aria-hidden="true"
            >
              <rect
                width="20"
                y={100 - (100 * events.length) / peak}
                height={(100 * events.length) / peak}
                fill="currentColor"
              />
            </svg>
          </button>
        ))}
      </div>
      <header>
        <small>3 hours ago</small>
        <small>Now</small>
      </header>
      {selected && (
        <Inspector title="Activity breakdown" close={() => inspect(undefined)}>
          <p>
            15 minutes ending {new Date(selected.until).toLocaleTimeString()}
          </p>
          <ResourceTable
            items={selected.events}
            row={(e) => (
              <span>
                {e.action} · {e.subject}
                <small>By {e.actor}</small>
              </span>
            )}
          />
        </Inspector>
      )}
    </>
  );
}

const samples = [
  { model: "Swift", tokens: 485, ms: 320, cost: 3, state: "Complete" },
  { model: "Atlas", tokens: 1230, ms: 840, cost: 12, state: "Complete" },
  { model: "Swift", tokens: 0, ms: 2000, cost: 0, state: "Timeout" },
  { model: "Atlas", tokens: 0, ms: 8, cost: 0, state: "Denied" },
];
function sample(id: number, people: Member[]) {
  return {
    ...samples[(id - 1) % samples.length],
    id,
    email: people[(id - 1) % people.length].email,
  };
}
const money = (n: number) => "$" + (n / 1000).toFixed(3);
export function Operations({ data }: { data: Snapshot }) {
  const [live, stream] = useState(false);
  const people = data.members.filter((m) => m.active);
  const [traces, set] = useState(() =>
    samples.map((_, i) => sample(i + 1, people)).reverse(),
  );
  const [selected, inspect] = useState<(typeof traces)[number]>();
  const [focused, focus] = useState(false);
  useEffect(() => {
    if (!live || selected || focused) return;
    const active = data.members.filter((m) => m.active);
    const timer = setInterval(
      () =>
        set((previous) => [
          sample(previous[0].id + 1, active),
          ...previous.slice(0, 99),
        ]),
      3000,
    );
    return () => clearInterval(timer);
  }, [live, selected, focused, data.members]);
  const total = (key: "cost" | "tokens" | "ms") =>
    traces.reduce((n, t) => n + t[key], 0);
  return (
    <>
      <header>
        <p>
          Simulated traffic · {traces.length} requests · No provider calls or
          charges
        </p>
        <button onClick={() => stream(!live)}>
          {live ? "Pause" : "Start stream"}
        </button>
      </header>
      {live && (
        <small>
          {focused || selected
            ? "Paused while inspecting. Move focus outside the list to resume."
            : "Streaming every 3 seconds · Latest 100 requests"}
        </small>
      )}
      <div className="stats">
        <div>
          Tokens<b>{total("tokens")}</b>
        </div>
        <div>
          Avg. latency<b>{Math.round(total("ms") / traces.length)} ms</b>
        </div>
        <div>
          Cost<b>{money(total("cost"))}</b>
        </div>
        <div>
          Exceptions<b>{traces.filter((t) => t.state !== "Complete").length}</b>
        </div>
      </div>
      <h3>Request traces</h3>
      <div onFocus={() => focus(true)} onBlur={() => focus(false)}>
        <ResourceTable
          items={traces.slice(0, 20)}
          row={(t) => (
            <button className="row" onClick={() => inspect(t)}>
              <span>
                {t.email}
                <small>
                  {t.model} · #{t.id}
                </small>
              </span>
              <span className={t.state === "Complete" ? "" : "warn"}>
                {t.state}
              </span>
              <span>
                {t.ms} ms
                <small>
                  {t.tokens} tokens · {money(t.cost)}
                </small>
              </span>
            </button>
          )}
        />
      </div>
      {selected && (
        <Inspector
          title={`Trace #${selected.id}`}
          close={() => inspect(undefined)}
        >
          <b>
            {selected.email} / {selected.model}
          </b>
          <p>
            {selected.state === "Denied"
              ? "Simulated usage limit reached. No model call."
              : selected.state === "Timeout"
                ? "Simulated provider timeout. Check before retrying."
                : "Simulated response delivered."}
          </p>
          Access check · 8 ms
          <br />
          Provider · {selected.ms - 8} ms
          <br />
          Usage · {selected.tokens} tokens · {money(selected.cost)}
        </Inspector>
      )}
    </>
  );
}
