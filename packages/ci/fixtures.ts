import type { Run, Workspace } from "./model.ts";
export function sample(): Workspace {
  const projects = ["app-kit", "field-notes", "atlas-web"],
    titles = [
      "Verify workspace access",
      "Build the web console",
      "Check subscription events",
      "Test invite delivery",
      "Validate session refresh",
      "Run browser checks",
      "Verify usage limits",
      "Check the SDK contract",
    ],
    branches = [
      "main",
      "main",
      "feat/billing",
      "main",
      "fix/session",
      "feat/console",
      "main",
      "feat/sdk",
    ];
  const runs: Run[] = Array.from({ length: 48 }, (_, i) => {
    const k = [5, 0, 2, 3, 4, 1, 7, 6][i % 8],
      state: Run["state"] =
        i === 1 || i === 4
          ? "Running"
          : i === 2
            ? "Queued"
            : [0, 10, 23, 39].includes(i)
              ? "Failed"
              : "Passed";
    return {
      id: 848 - i,
      title: titles[k],
      branch: branches[k],
      repo: projects[[0, 0, 1, 2, 0, 1, 0, 2][i % 8]],
      sha: ((0xafd3912 + i * 4399817) % 0xfffffff)
        .toString(16)
        .padStart(7, "0"),
      state,
      host: i === 2 ? null : i % 2,
      sec: [104, 51, 0, 89, 63, 114][i] ?? 32 + ((i * 47 + i * i * 7) % 131),
      wait: i === 2 ? 19 : 2 + ((i * 11) % 26),
      attempt: 1,
      age: i < 3 ? [1, 2, 3][i] : i * 30 - 12,
      infra: i === 0 || i === 23,
    };
  });
  return {
    runs,
    repos: projects.map((name) => ({ name, github: false })),
    hosts: [42, 26, 4].map((free, i) => ({
      name: `linux-0${i + 1}`,
      free,
      paused: false,
    })),
  };
}
