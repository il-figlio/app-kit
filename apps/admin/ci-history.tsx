import type { Snapshot } from "@app-kit/sdk";

export function CIHistory({
  history,
}: {
  history: NonNullable<Snapshot["ci"]>;
}) {
  const { repo, profile, github, jobs } = history;
  return (
    <div className="kit-ci">
      <div className="pad stack">
        <div>
          <h2>{repo}</h2>
          <p>
            Self-hosted · {github ? "GitHub App" : "Local Git"} ·{" "}
            {profile === "syntax" ? "JavaScript syntax" : profile}
          </p>
        </div>
        <p>Read-only · Latest 100 attempts. Refresh to check for updates.</p>
        <div className="panel">
          {jobs.length === 0 ? (
            <div className="line">No jobs yet.</div>
          ) : (
            jobs.map((job) => (
              <div className="line" key={job.id}>
                <div>
                  <details>
                    <summary>
                      #{job.id} · <code>{job.sha.slice(0, 10)}</code> · Attempt{" "}
                      {job.attempt}
                    </summary>
                    <p>
                      Revision <code>{job.sha}</code>
                    </p>
                    {job.started !== null && (
                      <p>
                        Queue: {Math.floor((job.started - job.created) / 1000)}s
                        {job.finished !== null &&
                          ` · Execution: ${Math.floor((job.finished - job.started) / 1000)}s`}
                      </p>
                    )}
                    {job.result && (
                      <p>
                        Result: {job.result.code} · Exit:{" "}
                        {job.result.exit ?? "none"}
                        {profile === "syntax" &&
                          ` · Files: ${job.result.files}`}
                      </p>
                    )}
                    {github && job.finished !== null && (
                      <p>
                        GitHub check:{" "}
                        {job.reported
                          ? "reported"
                          : job.retryAt
                            ? "delivery failed, retry pending"
                            : "pending"}
                      </p>
                    )}
                    {job.advice && (
                      <p>AI suggestion (advisory only): {job.advice}</p>
                    )}
                  </details>
                  <small>{new Date(job.created).toLocaleString()}</small>
                </div>
                <b>{job.status}</b>
              </div>
            ))
          )}
        </div>
        <p>
          Run controls and evidence signing stay on the worker. A passed check
          does not approve a release.
        </p>
      </div>
    </div>
  );
}
