export type Run = {
  id: number;
  repo: string;
  title: string;
  branch: string;
  sha: string;
  state: "Queued" | "Running" | "Passed" | "Failed" | "Canceled";
  host: number | null;
  sec: number;
  wait: number;
  age: number;
  infra: boolean;
  attempt: number;
  parent?: number;
};
export type Repo = { name: string; github: boolean };
export type Host = { name: string; free: number; paused: boolean };
export type Workspace = { hosts: Host[]; repos: Repo[]; runs: Run[] };
export const current = (s: Workspace, i: number) =>
  s.runs.find((r) => r.host === i && r.state === "Running");
export const available = (s: Workspace, i: number) =>
  !s.hosts[i].paused && s.hosts[i].free >= 10 && !current(s, i);
export const latest = (s: Workspace, name: string) =>
  s.runs.find((r) => r.repo === name && r.branch === "main");
export function validate(name: string, taken: string[], github = false) {
  const parts = name.split("/");
  if (
    parts.length !== (github ? 2 : 1) ||
    parts.some((p) => !/^[a-z0-9][a-z0-9._-]{0,62}$/i.test(p))
  )
    return github
      ? "Use owner/repository, without a URL or token."
      : "Use 1–63 letters, digits, dots, hyphens or underscores. Start with a letter or digit.";
  if (taken.some((t) => t.toLowerCase() === name.toLowerCase()))
    return "That name is already in use.";
  return "";
}
export type Action =
  | { type: "install"; name: string }
  | { type: "add"; repo: Repo }
  | { type: "toggle"; index: number }
  | { type: "finish" | "cancel" | "retry"; id: number }
  | { type: "push"; name: string };
export function change(state: Workspace, a: Action) {
  const s = structuredClone(state);
  const queue = (repo: string, prev?: Run) => {
    const id = s.runs[0].id + 1;
    s.runs.unshift({
      id,
      repo,
      title: prev?.title ?? "Verify main branch",
      sha: prev?.sha ?? (id * 4919).toString(16).padStart(7, "0"),
      branch: prev?.branch ?? "main",
      age: 0,
      sec: 0,
      wait: 0,
      host: null,
      state: "Queued",
      attempt: (prev?.attempt ?? 0) + 1,
      parent: prev?.id,
      infra: prev?.infra ?? false,
    });
  };
  if (a.type === "install") {
    if (
      validate(
        a.name,
        s.hosts.map((h) => h.name),
      )
    )
      return state;
    s.hosts.push({ name: a.name, free: 64, paused: false });
  } else if (a.type === "add") {
    if (
      validate(
        a.repo.name,
        s.repos.map((r) => r.name),
        a.repo.github,
      )
    )
      return state;
    s.repos.push(a.repo);
    queue(a.repo.name);
  } else if (a.type === "push") {
    if (!s.repos.some((r) => r.name === a.name)) return state;
    queue(a.name);
  } else if (a.type === "toggle") {
    const h = s.hosts[a.index];
    if (h.free < 10) h.free += 20;
    else h.paused = !h.paused;
  } else {
    const r = s.runs.find((r) => r.id === a.id);
    if (!r) return state;
    if (a.type === "retry") {
      if (
        !["Failed", "Canceled"].includes(r.state) ||
        s.runs.some((x) => x.parent === r.id)
      )
        return state;
      queue(r.repo, r);
    } else if (a.type === "cancel" && ["Queued", "Running"].includes(r.state))
      r.state = "Canceled";
    else if (a.type === "finish" && r.state === "Running") {
      r.state =
        !r.infra &&
        s.runs.some(
          (x) => x.repo === r.repo && x.sha === r.sha && x.state === "Failed",
        )
          ? "Failed"
          : "Passed";
      r.sec = 96;
    } else return state;
  }
  const waiting = s.runs.filter((r) => r.state === "Queued");
  s.hosts.forEach((_, i) => {
    if (available(s, i)) {
      const r = waiting.pop();
      if (r) {
        r.host = i;
        r.state = "Running";
        r.sec = 1;
      }
    }
  });
  return s;
}
