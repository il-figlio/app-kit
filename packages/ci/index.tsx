import { useEffect, useState } from "react";
import { AppKitMark } from "../mark.tsx";
import {
  available,
  change,
  current,
  latest,
  type Action,
  type Run,
} from "./model.ts";
import { sample } from "./fixtures.ts";
import { Setup } from "./setup.tsx";
import { Runs, Detail, type Screen } from "./runs.tsx";
import { Icon, Title, Stats, Tag, time, percent, money } from "./ui.tsx";
import "./style.css";

function Runners({ state: s, send, href }: Screen) {
  const waiting = s.runs.filter((r) => r.state === "Queued").reverse();
  return (
    <>
      <Title
        title="Runners"
        sub={`${s.hosts.filter((_, i) => current(s, i)).length} busy · ${s.hosts.filter((_, i) => available(s, i)).length} available · ${waiting.length} queued`}
      >
        <a className="primary" href={href("install")}>
          + Install runner
        </a>
      </Title>
      <div className="panel">
        {s.hosts.map((h, i) => {
          const r = current(s, i),
            held = h.free < 10;
          return (
            <div className="machine" key={h.name}>
              <div>
                <Tag
                  state={
                    held
                      ? "Held"
                      : h.paused
                        ? "Queued"
                        : r
                          ? "Running"
                          : "Passed"
                  }
                  label={
                    held
                      ? "Low disk"
                      : h.paused
                        ? r
                          ? "Draining"
                          : "Paused"
                        : r
                          ? "Busy"
                          : "Idle"
                  }
                />
                <h2>{h.name}</h2>
                <p>Ubuntu · x64</p>
              </div>
              <div>
                <small>Current run</small>
                {r ? (
                  <a href={href("run/" + r.id)}>
                    #{r.id} {r.repo}
                  </a>
                ) : (
                  <p>None</p>
                )}
              </div>
              <div className={held ? "Held" : "Passed"}>
                <b>{h.free} GB free</b>
                <div className="meter">
                  <i style={{ width: 100 - h.free + "%" }} />
                </div>
                <p>{100 - h.free} of 100 GB used</p>
              </div>
              <button onClick={() => send({ type: "toggle", index: i })}>
                {held ? "Free cache" : h.paused ? "Resume" : "Pause"}
              </button>
            </div>
          );
        })}
      </div>
      <p className="note">
        One job per worker. Pause lets active work finish. Below 10 GB free, new
        jobs wait. Free cache simulates reclaiming 20 GB of expired files.
      </p>
      <h2 className="section-title">Waiting for capacity</h2>
      <div className="panel">
        {waiting.length ? (
          waiting.map((r) => (
            <a key={r.id} className="line" href={href("run/" + r.id)}>
              #{r.id} · {r.title}
              <Icon name="next" />
            </a>
          ))
        ) : (
          <div className="line">Queue empty</div>
        )}
      </div>
    </>
  );
}
function Usage({
  state: s,
  show,
}: {
  state: Screen["state"];
  show: (repo: string) => void;
}) {
  const seconds = (runs: Run[]) => runs.reduce((n, r) => n + r.sec, 0),
    first = s.runs.filter((r) => r.attempt === 1),
    passes = s.runs.filter((r) => r.state === "Passed"),
    total = seconds(s.runs) * 0.0005 + 2.4;
  return (
    <>
      <Title
        title="Usage"
        sub="Last 24 hours · Estimated self-hosted costs in USD"
      />
      <div className="panel summary">
        <Stats
          values={{
            "First-pass rate": percent(
              first.filter((r) => r.state === "Passed").length,
              first.length,
            ),
            "Runner time": time(seconds(s.runs)),
            "Estimated total": money(total),
            "Per passing push": passes.length
              ? money(total / passes.length)
              : "—",
          }}
        />
      </div>
      <h2 className="section-title">Compute by repository</h2>
      <div className="panel">
        {s.repos.map(({ name }) => {
          const list = s.runs.filter((r) => r.repo === name),
            n = list.filter((r) => r.attempt > 1).length;
          return (
            <div className="line" key={name}>
              <div>
                <b>{name}</b>
                <p>
                  {list.length} {list.length === 1 ? "attempt" : "attempts"} ·{" "}
                  {n} {n === 1 ? "retry" : "retries"} · {time(seconds(list))}
                </p>
                <div className="meter">
                  <i
                    style={{ width: percent(seconds(list), seconds(s.runs)) }}
                  />
                </div>
              </div>
              <b>{money(seconds(list) * 0.0005)}</b>
              <button onClick={() => show(name)}>View runs</button>
            </div>
          );
        })}
        <div className="line">
          Fixed daily infrastructure<b>$2.40</b>
        </div>
      </div>
      <p className="note">
        $0.03 per active runner-minute plus $2.40 daily overhead. First-pass
        rate includes pending and canceled pushes. Cost per passing push
        includes retries and overhead.
      </p>
    </>
  );
}
export function useCI() {
  return useState(sample);
}
export function Dashboard({
  model,
  prefix = "",
}: {
  model: ReturnType<typeof useCI>;
  prefix?: string;
}) {
  const [s, set] = model,
    [scope, select] = useState(""),
    [version, reset] = useState(0);
  const read = () => location.hash.slice(1 + prefix.length),
    [route, setRoute] = useState(read);
  useEffect(() => {
    const sync = () => {
      setRoute(read());
      window.scrollTo(0, 0);
    };
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, [prefix]);
  const href = (path: string) => "#" + prefix + path;
  const show = (name: string) => {
    select(name);
    location.hash = href("runs");
  };
  function send(a: Action) {
    const next = change(s, a);
    set(next);
    if (a.type === "install") location.hash = href("runners");
    else if (next.runs.length > s.runs.length) {
      select("");
      location.hash = href("run/" + next.runs[0].id);
    }
  }
  const screen = { state: s, href, send },
    run = s.runs.find((r) => route === "run/" + r.id),
    tab =
      route === "install"
        ? "runners"
        : route === "add"
          ? "repositories"
          : ["repositories", "runners", "usage"].includes(route)
            ? route
            : "runs";
  return (
    <div className="kit-ci">
      <div className="ci-header">
        <div className="wrap">
          {!prefix && (
            <div className="brand">
              <AppKitMark size={27} />
              App Kit <span>/</span> <i>CI</i>
            </div>
          )}
          <div className="ci-nav" role="navigation" aria-label="CI">
            {(["Runs", "Repositories", "Runners", "Usage"] as const).map(
              (label) => (
                <a
                  key={label}
                  href={href(label.toLowerCase())}
                  aria-current={
                    tab === label.toLowerCase() ? "page" : undefined
                  }
                >
                  <Icon name={label} />
                  {label}
                </a>
              ),
            )}
          </div>
          <div className="demo flex right">
            <span>Simulated data</span>
            <button
              className="plain"
              onClick={() => {
                set(sample());
                reset(version + 1);
                show("");
              }}
            >
              Reset demo
            </button>
          </div>
        </div>
      </div>
      <div className="ci-body" key={version}>
        {route === "install" || route === "add" ? (
          <Setup
            key={route}
            state={s}
            send={send}
            runner={route === "install"}
            back={href(tab)}
          />
        ) : run ? (
          <Detail key={run.id} {...screen} run={run} />
        ) : route === "runners" ? (
          <Runners {...screen} />
        ) : route === "usage" ? (
          <Usage state={s} show={show} />
        ) : route === "repositories" ? (
          <>
            <Title
              title="Repositories"
              sub="Use local Git or connect selected repositories with a GitHub App."
            >
              <a className="primary" href={href("add")}>
                + Add repository
              </a>
            </Title>
            <div className="panel">
              {s.repos.map(({ name, github }) => {
                const r = latest(s, name)!;
                return (
                  <div className="line" key={name}>
                    <div>
                      <b>{name}</b>
                      <p>
                        {github
                          ? "GitHub App · Push to main"
                          : "Local Git · Manual"}
                      </p>
                    </div>
                    <a href={href("run/" + r.id)}>
                      #{r.id} <Tag state={r.state} />
                    </a>
                    <button onClick={() => show(name)}>View runs</button>
                    <button onClick={() => send({ type: "push", name })}>
                      {github ? "Simulate push" : "Run main"}
                    </button>
                  </div>
                );
              })}
            </div>
            <p className="note">
              Each simulated push creates a new revision. To reuse an existing
              check, choose Run workflow → Latest main commit.
            </p>
          </>
        ) : (
          <Runs {...screen} scope={scope} select={select} />
        )}
        <p className="note">
          Sample workspace · No live connections. Reload or reset to restore
          sample data.
        </p>
      </div>
    </div>
  );
}
