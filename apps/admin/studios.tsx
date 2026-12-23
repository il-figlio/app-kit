import { useState } from "react";
import { Identity, type Appearance } from "@app-kit/sdk/ui";
import type { Module, Snapshot } from "@app-kit/sdk";

export type Settings = {
  hidden: string[];
  compact: boolean;
  avatars: boolean;
  styles: Record<number, Appearance>;
};
export function loadSettings(key: string): Settings {
  const empty = { hidden: [], compact: false, avatars: true, styles: {} };
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? "null");
    if (
      !Array.isArray(saved?.hidden) ||
      !saved.styles ||
      typeof saved.styles !== "object"
    )
      return empty;
    const styles: Record<number, Appearance> = {};
    for (const id of Object.keys(saved.styles)) {
      const style = saved.styles[id];
      if (Number.isSafeInteger(style?.seed) && Number.isInteger(style.hue))
        styles[Number(id)] = style;
    }
    return {
      hidden: saved.hidden.filter((v: unknown) => typeof v === "string"),
      compact: saved.compact === true,
      avatars: saved.avatars !== false,
      styles,
    };
  } catch {
    return empty;
  }
}
export type Preferences = {
  settings: Settings;
  save: (next: Settings) => Promise<boolean>;
};
const palette = [
  ["Clay", 18],
  ["Sky", 207],
  ["Iris", 265],
  ["Mint", 154],
  ["Gold", 43],
  ["Rose", 320],
  ["Teal", 180],
  ["Lime", 90],
  ["Indigo", 225],
] as const;
export function IdentityStudio({
  data,
  settings,
  save,
  team,
}: { data: Snapshot; team: string } & Preferences) {
  const choices = [
    ...data.members.map((m) => ({ id: m.id, label: m.email })),
    { id: -1, label: "Orbit · Agent" },
    { id: -2, label: "Field Mac · Device" },
    { id: -3, label: team + " · Workspace" },
  ];
  const [id, select] = useState(choices[0].id);
  const [drafts, edit] = useState<Record<number, Appearance>>({});
  const [notice, announce] = useState("");
  const draft = drafts[id] ??
    settings.styles[id] ?? { seed: id, hue: Math.abs(id * 137) % 360 };
  function update(value: Appearance) {
    edit({ ...drafts, [id]: value });
    announce("");
  }
  function clear() {
    edit((current) => {
      if (current[id] !== draft) return current;
      const next = { ...current };
      delete next[id];
      return next;
    });
    announce("");
  }
  function pick(n: number) {
    select(n);
    announce("");
  }
  return (
    <>
      <p>
        Choose a person, agent, device or workspace. Changes stay in this
        browser.
      </p>
      <div className="split">
        <div className="canvas">
          <Identity id={id} label="" appearance={draft} />
        </div>
        <div>
          <label>
            Identity
            <select value={id} onChange={(e) => pick(Number(e.target.value))}>
              {choices.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </select>
          </label>
          <h3>Color</h3>
          <div className="palette">
            {palette.map(([name, hue]) => (
              <button
                aria-label={name}
                key={name}
                aria-pressed={hue === draft.hue}
                onClick={() => update({ ...draft, hue })}
              >
                <svg width="28" height="28" aria-hidden="true">
                  <circle cx="14" cy="14" r="13" fill={`hsl(${hue} 62% 48%)`} />
                </svg>
              </button>
            ))}
          </div>
          <div className="actions">
            <button onClick={() => update({ ...draft, seed: draft.seed + 1 })}>
              Next pattern
            </button>
            <button
              aria-disabled={!drafts[id]}
              onClick={() => drafts[id] && clear()}
            >
              Undo
            </button>
          </div>
          <div className="actions">
            <button
              className="primary"
              aria-disabled={!drafts[id]}
              onClick={async () => {
                if (!drafts[id]) return;
                announce("");
                if (
                  await save({
                    ...settings,
                    styles: { ...settings.styles, [id]: draft },
                  })
                ) {
                  clear();
                  announce("Identity saved");
                }
              }}
            >
              Save identity
            </button>
            <small role="status">{notice}</small>
          </div>
        </div>
      </div>
      <h3>Studio identities</h3>
      <div className="actions">
        {choices.map((c) => (
          <button
            key={c.id}
            title={c.label}
            aria-label={"Edit " + c.label}
            aria-pressed={id === c.id}
            onClick={() => pick(c.id)}
          >
            <Identity id={c.id} label="" appearance={settings.styles[c.id]} />
          </button>
        ))}
      </div>
    </>
  );
}
export function ModuleStudio({
  settings,
  save,
  entries,
}: Preferences & { entries: Module<unknown>[] }) {
  const [draft, edit] = useState(settings),
    [message, setMessage] = useState("");
  function change(next: Settings) {
    edit(next);
    setMessage("");
  }
  const visible = (entry: Module<unknown>) =>
    entry.required || !draft.hidden.includes(entry.id);
  return (
    <>
      <p>
        Preview your sidebar. Hidden views stay available by direct link.
        Permissions never change here.
      </p>
      <div className="split">
        <div>
          {entries.map((m) => (
            <label className="toggle" key={m.id}>
              {m.label}
              <input
                type="checkbox"
                disabled={m.required}
                checked={visible(m)}
                onChange={(e) =>
                  change({
                    ...draft,
                    hidden: e.target.checked
                      ? draft.hidden.filter((id) => id !== m.id)
                      : [...draft.hidden, m.id],
                  })
                }
              />
            </label>
          ))}
          <h3>Display</h3>
          {(["compact", "avatars"] as const).map((k) => (
            <label className="toggle" key={k}>
              {k === "compact" ? "Compact rows" : "Show pixel identities"}
              <input
                type="checkbox"
                checked={draft[k]}
                onChange={(e) => change({ ...draft, [k]: e.target.checked })}
              />
            </label>
          ))}
          <div className="actions">
            <button onClick={() => change(settings)}>Discard</button>
            <button
              className="primary"
              onClick={async () => {
                setMessage("");
                if (await save(draft)) setMessage("Changes applied");
              }}
            >
              Apply changes
            </button>
          </div>
          <small role="status">{message}</small>
        </div>
        <div className="preview">
          <small>Navigation preview</small>
          {entries.filter(visible).map((m) => (
            <div key={m.id}>{m.label}</div>
          ))}
        </div>
      </div>
    </>
  );
}
