import { useEffect, useRef, useState } from "react";
import { validate, type Workspace, type Action } from "./model.ts";

export function Setup({
  state,
  runner,
  send,
  back,
}: {
  state: Workspace;
  runner: boolean;
  send: (a: Action) => void;
  back: string;
}) {
  const [step, setStep] = useState(0),
    [github, setGithub] = useState(true),
    [name, setName] = useState(runner ? "linux-04" : "demo/notes"),
    [error, setError] = useState(""),
    [check, setCheck] = useState("");
  const titles = runner
    ? ["Name the runner", "Check the host", "Register the runner"]
    : [
        "Choose a repository",
        github ? "Review GitHub App access" : "Review local access",
        "Start the first check",
      ];
  const id = name.trim();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), [step]);
  return (
    <div className="setup">
      <a className="back" href={back}>
        ← {runner ? "Runners" : "Repositories"}
      </a>
      <div className="rail">
        {titles.map((t, i) => (
          <i key={t} className={i <= step ? "done" : ""} />
        ))}
      </div>
      <form
        className="panel pad stack"
        onSubmit={(e) => {
          e.preventDefault();
          const issue = validate(
            id,
            (runner ? state.hosts : state.repos).map((x) => x.name),
            !runner && github,
          );
          if (issue) {
            setError(issue);
            return;
          }
          if (step === 1 && check !== "pass") return;
          if (step < 2) {
            setStep(step + 1);
            return;
          }
          send(
            runner
              ? { type: "install", name: id }
              : { type: "add", repo: { name: id, github } },
          );
        }}
      >
        <div>
          <div className="step">
            {runner ? "Runner installation" : "Repository setup"} · {step + 1}{" "}
            of 3
          </div>
          <h1 ref={heading} tabIndex={-1}>
            {titles[step]}
          </h1>
          <p>
            Simulation only. Use sample names. No GitHub access, credentials or
            machine changes.
          </p>
        </div>
        {step === 0 && (
          <>
            {!runner && (
              <label>
                Source
                <select
                  value={github ? "github" : "local"}
                  onChange={(e) => {
                    const gh = e.target.value === "github";
                    setGithub(gh);
                    setName(gh ? "demo/notes" : "notes");
                    setError("");
                  }}
                >
                  <option value="github">GitHub App</option>
                  <option value="local">Local Git · no provider</option>
                </select>
              </label>
            )}
            <label>
              {runner
                ? "Runner name"
                : github
                  ? "Owner/repository"
                  : "Repository name"}
              <input
                required
                maxLength={127}
                value={name}
                onChange={(e) => {
                  setName(e.target.value);
                  setError("");
                }}
              />
            </label>
            <div className="summary">
              <b>
                {runner
                  ? "Self-hosted · Ubuntu x64"
                  : github
                    ? "Selected repository only"
                    : "Manual workflow"}
              </b>
              <p>
                {runner
                  ? "One job at a time. Use a dedicated, unprivileged account with an isolated workspace."
                  : github
                    ? "Only trusted pushes to main trigger a check. Forks never run on your machines."
                    : "Use the local checkout without connecting GitHub. No webhook or remote status updates."}
              </p>
            </div>
          </>
        )}
        {step === 1 && (
          <>
            <div className="summary">
              <b>{id}</b>
              {runner ? (
                <>
                  <p>Linux x64 · Node 24 · Chrome · 10 GB minimum free</p>
                  <p>
                    Verify the runner package before installing. Register with a
                    single-use code, then confirm the first heartbeat.
                  </p>
                </>
              ) : github ? (
                <>
                  <p>
                    Read metadata and contents. Write check results. Subscribe
                    to push events only.
                  </p>
                  <p>
                    No access to other repositories, deployments, secrets or
                    administration.
                  </p>
                </>
              ) : (
                <p>
                  Read the selected checkout at a pinned revision. Store results
                  locally.
                </p>
              )}
            </div>
            <div className="ci-actions">
              <button type="button" onClick={() => setCheck("fail")}>
                {runner
                  ? "Simulate low disk"
                  : github
                    ? "Deny access"
                    : "Simulate missing main"}
              </button>
              <button
                type="button"
                className="primary"
                onClick={() => setCheck("pass")}
              >
                {runner
                  ? "Simulate healthy host"
                  : github
                    ? "Simulate authorization"
                    : "Verify demo checkout"}
              </button>
            </div>
            {check === "fail" && (
              <p className="issue" role="alert">
                {runner
                  ? "4 GB free. Clear expired files or choose a larger disk, then retry."
                  : github
                    ? "Access denied. No installation was created. Retry or choose local Git."
                    : "No main branch found. Select a checkout with main."}
              </p>
            )}
            {check === "pass" && (
              <p role="status">
                {runner
                  ? "Preflight passed · 64 GB free · Ready to pair"
                  : github
                    ? "Access approved · Sample push signature accepted"
                    : "Demo revision found on main"}
              </p>
            )}
          </>
        )}
        {step === 2 && (
          <div className="summary">
            <b>{id}</b>
            <p>
              {runner
                ? "Pair this simulated host with this workspace. The oldest waiting job will start automatically."
                : `${github ? "GitHub App · Check run on push" : "Local Git · Manual"} · main · Linux x64`}
            </p>
            <pre>
              {runner
                ? "Enrollment: single use\nConcurrency: 1\nHeartbeat: simulated"
                : "npm ci\nnpm run build\nnode --test tests/browser.mjs"}
            </pre>
          </div>
        )}
        {error && (
          <p role="alert" className="issue">
            {error}
          </p>
        )}
        <div className="ci-actions">
          {step > 0 ? (
            <button
              type="button"
              onClick={() => {
                setStep(step - 1);
                setCheck("");
              }}
            >
              Back
            </button>
          ) : (
            <a href={back}>Cancel</a>
          )}
          <button className="primary" disabled={step === 1 && check !== "pass"}>
            {step < 2
              ? "Continue"
              : runner
                ? "Register demo runner"
                : "Add and run"}
          </button>
        </div>
      </form>
    </div>
  );
}
