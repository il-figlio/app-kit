import { useState, useEffect } from "react";
import { AppKitMark } from "../../packages/mark.tsx";
import "./releases.css";

const paths = [
  {
    id: "native",
    label: "Native build",
    version: "2.4.0 (128)",
    title: "Share with TestFlight",
    sub: "Xcode 27.2 · demo-mac",
    icon: "M7 3h10v18H7z M11 18h2",
    steps: ["Signed archive", "Apple processing", "Internal testing"],
    actions: ["Upload to Apple", "Check processing", "Share build"],
    done: "Shared",
  },
  {
    id: "update",
    label: "Expo update",
    version: "Patch 17",
    title: "Fix the clipped note title",
    sub: "iOS · runtime 9b32ac",
    icon: "M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5",
    steps: ["Runtime check", "10% rollout", "Full rollout"],
    actions: ["Verify update", "Start at 10%", "Expand to 100%"],
    done: "Live",
  },
  {
    id: "config",
    label: "Remote config",
    version: "Revision 36",
    title: "Adjust the sync interval",
    sub: "iOS · existing setting",
    icon: "M4 7h5m4 0h7M4 17h9m4 0h3M9 4h4v6H9zM13 14h4v6h-4z",
    steps: ["Validate value", "Preview change", "Publish setting"],
    actions: ["Validate", "Preview", "Apply setting"],
    done: "Applied",
  },
];
function initial() {
  return {
    steps: [0, 0, 0],
    group: "Core team",
    runtime: "9b32ac",
    interval: "30",
    paused: false,
    events: [
      "Build 128 archived on demo-mac",
      "Patch 17 exported for runtime 9b32ac",
      "Revision 36 drafted from the 60s default",
    ],
  };
}
export function useReleases() {
  return useState(initial);
}
export function Releases({
  model,
  standalone = false,
}: {
  model: ReturnType<typeof useReleases>;
  standalone?: boolean;
}) {
  const [state, set] = model;
  const [hash, route] = useState(location.hash);
  useEffect(() => {
    const sync = () => route(location.hash);
    sync();
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, []);
  const i = Math.max(
      0,
      paths.findIndex((p) => hash === "#releases/" + p.id),
    ),
    p = paths[i],
    step = state.steps[i],
    done = step === 3;
  const blocked =
    i === 1 && state.runtime !== "9b32ac"
      ? "Runtime mismatch. Select the matching build or ship a new binary."
      : i === 2 &&
          (!/^\d+$/.test(state.interval) ||
            +state.interval < 15 ||
            +state.interval > 300 ||
            +state.interval === 60)
        ? "Use a whole number from 15 to 300 that differs from 60."
        : "";
  const target = [
    state.group +
      " · " +
      (state.group === "Core team" ? "8" : "24") +
      " testers",
    "Runtime " + state.runtime,
    "60s → " + state.interval + "s",
  ][i];
  const description = [
    [
      "The archive is signed. Uploading sends build 128 to Apple for processing.",
      "Apple is processing build 128. Wait for a valid build before sharing.",
      `Build 128 is valid. Only ${state.group} will receive access.`,
      `Build 128 is available to ${state.group} in TestFlight.`,
    ],
    [
      "Only compatible builds can load this presentation fix.",
      "Signature verified. The first wave reaches 120 of 1,200 eligible devices.",
      state.paused
        ? "Rollout paused. Existing installations keep the patch."
        : "120 devices received the patch. No launch failures reported.",
      "All 1,200 eligible devices received patch 17.",
    ],
    [
      "Change the existing refresh timer without shipping a binary.",
      "Value accepted. Preview the effect before applying it.",
      `Each active client will request a sync every ${state.interval} seconds instead of 60.`,
      `Clients now request a sync every ${state.interval} seconds.`,
    ],
  ][i][step];
  function change(next: number, event: string, paused = false) {
    set({
      ...state,
      paused: i === 1 ? paused : state.paused,
      steps: state.steps.map((n, k) => (k === i ? next : n)),
      events: [`${p.version} · ${event}`, ...state.events],
    });
  }
  const outcomes = [
    ["Uploaded to Apple", "Processing complete", `Shared with ${state.group}`],
    ["Runtime and signature verified", "Released to 10%", "Released to 100%"],
    ["Value validated", `Previewed ${target}`, `Applied ${target}`],
  ];
  return (
    <div className={"releases" + (standalone ? " standalone" : "")}>
      <div className="rel-bar">
        <div>
          {standalone && (
            <>
              <AppKitMark size={26} />
              App Kit <span>/</span>
            </>
          )}{" "}
          Field Notes
          {!standalone && <small>Interactive demo · No live changes</small>}
        </div>
        <button
          onClick={() => {
            set(initial());
            location.hash = "releases/native";
          }}
        >
          Reset demo
        </button>
      </div>
      {standalone && (
        <div className="rel-title">
          <h2>Releases</h2>
          <span>Interactive demo · No live changes</span>
        </div>
      )}
      <div className="rel-grid">
        <div className="rel-list" role="navigation" aria-label="Delivery paths">
          {paths.map((item, k) => (
            <a
              key={item.id}
              href={"#releases/" + item.id}
              aria-current={k === i ? "page" : undefined}
            >
              <svg
                viewBox="0 0 24 24"
                width="23"
                height="23"
                aria-hidden="true"
              >
                <path
                  d={item.icon}
                  stroke="currentColor"
                  fill="none"
                  strokeWidth="1.6"
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />
              </svg>
              <div>
                {item.label}
                <span>
                  {item.version} ·{" "}
                  {state.steps[k] === 3
                    ? item.done
                    : k === 1 && state.paused
                      ? "Paused"
                      : state.steps[k] === 0
                        ? "Ready"
                        : k === 1 && state.steps[k] === 2
                          ? "10%"
                          : "In progress"}
                </span>
              </div>
            </a>
          ))}
        </div>
        <div id={"releases/" + p.id} className="rel-detail">
          <div className="rel-caption">
            {p.version} <span> / </span> {p.sub}
          </div>
          <h3>{p.title}</h3>
          <div className="rel-track">
            {p.steps.map((s, k) => (
              <div
                key={s}
                className={step > k ? "complete" : step === k ? "current" : ""}
              >
                <b>{step > k ? "✓" : k + 1}</b>
                {s}
              </div>
            ))}
          </div>
          <div className="rel-control">
            {i === 0 ? (
              <label>
                Internal group
                <select
                  disabled={done}
                  value={state.group}
                  onChange={(e) => set({ ...state, group: e.target.value })}
                >
                  <option>Core team</option>
                  <option>QA team</option>
                </select>
              </label>
            ) : i === 1 ? (
              <label>
                Installed runtime
                <select
                  disabled={step > 0}
                  value={state.runtime}
                  onChange={(e) => set({ ...state, runtime: e.target.value })}
                >
                  <option>9b32ac</option>
                  <option>74c10e</option>
                </select>
              </label>
            ) : (
              <label>
                Sync interval (seconds)
                <input
                  type="number"
                  min="15"
                  max="300"
                  disabled={step > 0}
                  value={state.interval}
                  onChange={(e) => set({ ...state, interval: e.target.value })}
                />
              </label>
            )}
            <div>{target}</div>
          </div>
          <div className="rel-message" role="status">
            {blocked || description}
          </div>
          <div className="rel-actions">
            {!done && (
              <button
                className="primary"
                disabled={!!blocked || (i === 1 && state.paused)}
                onClick={() => change(step + 1, outcomes[i][step])}
              >
                {p.actions[step]}
              </button>
            )}
            {i === 1 && step === 2 && (
              <button
                onClick={() =>
                  change(
                    step,
                    state.paused ? "Resumed" : "Paused",
                    !state.paused,
                  )
                }
              >
                {state.paused ? "Resume" : "Pause"}
              </button>
            )}
            {i === 1 && step >= 2 && (
              <button
                onClick={() => change(0, "Rolled back to embedded bundle")}
              >
                Roll back
              </button>
            )}
            {i === 2 && step > 0 && (
              <button
                onClick={() =>
                  change(0, done ? "Restored 60s default" : "Returned to draft")
                }
              >
                {done ? "Restore 60s" : "Edit value"}
              </button>
            )}
            {done && <b>✓ {p.done}</b>}
          </div>
        </div>
      </div>
      <div className="rel-log">
        <h3>Release history</h3>
        {state.events.map((event, k) => (
          <div key={state.events.length - k}>
            <span>#{String(state.events.length - k).padStart(2, "0")}</span>
            {event}
          </div>
        ))}
      </div>
    </div>
  );
}
