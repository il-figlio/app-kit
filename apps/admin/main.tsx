import {
  useState,
  useEffect,
  useRef,
  type ReactNode,
  type FormEvent,
} from "react";
import { createRoot } from "react-dom/client";
import { AppKitMark } from "../../packages/mark.tsx";
import {
  ApiError,
  client,
  registry,
  type Snapshot,
  type User,
} from "@app-kit/sdk";
import { Identity, Inspector, ResourceTable } from "@app-kit/sdk/ui";
import {
  IdentityStudio,
  ModuleStudio,
  loadSettings,
  type Preferences,
} from "./studios.tsx";
import { Metrics, Operations } from "./monitoring.tsx";
import "./style.css";
import { Dashboard, useCI } from "@app-kit/ci";
import { CIHistory } from "./ci-history.tsx";
import { Releases, useReleases } from "../releases/releases.tsx";

const api = client();
function forAccount(id: number) {
  return client((path, init) => {
    const headers = new Headers(init?.headers);
    headers.set("X-Expected-Member", String(id));
    return fetch(path, { ...init, headers });
  });
}
async function readWorkspace() {
  const current = await api.me();
  const state =
    current.role === "Admin" ? await forAccount(current.id).admin() : undefined;
  return { current, state };
}
type Issued = { email: string; code: string };
type Run = (action?: () => Promise<void>) => void;
type Props = {
  releases: ReturnType<typeof useReleases>;
  ci: ReturnType<typeof useCI>;
  account: typeof api;
  issued: (invite: Issued) => void;
  data: Snapshot;
  run: Run;
  busy: boolean;
  team: string;
} & Preferences;
function SignIn({ run }: { run: Run }) {
  const [admin, setAdmin] = useState(true);
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    run(async () => {
      if (admin) {
        const file = data.get("key") as File;
        if (file.name !== "admin.key" || file.size !== 64)
          throw Error("Choose .data/admin.key");
        await api.demo(String(data.get("team")), await file.text());
      } else
        await api.redeem(
          String(data.get("email")),
          String(data.get("code")).trim(),
        );
    });
  }
  return (
    <article>
      <h1>Local workspace</h1>
      <p>Private demo · Synthetic accounts only</p>
      <nav>
        {["Admin", "Join with code"].map((v, i) => (
          <button
            key={v}
            aria-pressed={admin === (i === 0)}
            onClick={() => setAdmin(i === 0)}
          >
            {v}
          </button>
        ))}
      </nav>
      <form onSubmit={submit}>
        {admin ? (
          <>
            <label>
              Workspace
              <select name="team">
                <option>Studio</option>
                <option>Garden</option>
              </select>
            </label>
            <label>
              Local admin file
              <input name="key" type="file" required />
            </label>
            <small>
              Choose .data/admin.key from the checkout. On Mac, press ⇧⌘. to
              show hidden files.
            </small>
          </>
        ) : (
          <>
            <label>
              Invited email
              <input
                name="email"
                type="email"
                placeholder="sam@example.test"
                required
              />
            </label>
            <label>
              One-time code
              <input name="code" autoComplete="off" type="password" required />
            </label>
          </>
        )}
        <button className="primary">
          {admin ? "Open console" : "Join workspace"}
        </button>
      </form>
    </article>
  );
}
function People({ data, run, settings, account }: Props) {
  const [q, search] = useState(""),
    [role, filter] = useState(""),
    [id, select] = useState<number>();
  const person = data.members.find((m) => m.id === id);
  const identity = (m: Snapshot["members"][number]) =>
    settings.avatars ? (
      <Identity id={m.id} label={m.email} appearance={settings.styles[m.id]} />
    ) : (
      m.email
    );
  return (
    <>
      <div className="tools">
        <input
          aria-label="Search people"
          placeholder="Search people"
          type="search"
          value={q}
          onChange={(e) => search(e.target.value)}
        />
        <select
          aria-label="Role"
          value={role}
          onChange={(e) => filter(e.target.value)}
        >
          <option value="">All roles</option>
          <option>Admin</option>
          <option>Member</option>
        </select>
      </div>
      <ResourceTable
        items={data.members.filter(
          (m) =>
            (!role || role === m.role) && m.email.includes(q.toLowerCase()),
        )}
        row={(m) => (
          <button className="row" onClick={() => select(m.id)}>
            {identity(m)}
            <small>
              {m.role} · {m.active ? "Active" : "Suspended"} ›
            </small>
          </button>
        )}
      />
      {person && (
        <Inspector title="Access details" close={() => select(undefined)}>
          {identity(person)}
          <p>
            {person.role} · {person.active ? "Active" : "Suspended"}
          </p>
          {person.role === "Member" && (
            <>
              <p>
                {person.active
                  ? "Suspension closes all sessions and cancels pending codes."
                  : "Restoring access requires a new sign-in code."}
              </p>
              <button
                onClick={() => {
                  select(undefined);
                  run(() => account.access(person.id, !person.active));
                }}
              >
                {person.active ? "Suspend access" : "Restore access"}
              </button>
            </>
          )}
        </Inspector>
      )}
    </>
  );
}
function Invites({ data, run, busy, account, issued }: Props) {
  const [email, setEmail] = useState("");
  return (
    <>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (busy) return;
          run(async () => {
            issued({ email, ...(await account.invite(email)) });
            setEmail("");
          });
        }}
      >
        <label>
          Member email
          <input
            type="email"
            required
            placeholder="sam@example.test"
            readOnly={busy}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </label>
        <small>
          One use · 7 days · Replaces any pending code for this address. No
          email is sent.
        </small>
        <button className="primary" aria-disabled={busy}>
          Create invite
        </button>
      </form>
      <ResourceTable
        items={data.invites}
        row={(item) => (
          <>
            <span>
              {item.email}
              <small>
                {item.state}
                {item.state === "Pending"
                  ? " · Expires " + new Date(item.expires).toLocaleDateString()
                  : ""}
              </small>
            </span>
            {item.state === "Pending" && (
              <button
                aria-disabled={busy}
                onClick={() => !busy && run(() => account.revoke(item.id))}
              >
                Revoke
              </button>
            )}
          </>
        )}
      />
    </>
  );
}
function InviteReceipt({ email, code, close }: Issued & { close: () => void }) {
  return (
    <Inspector title="Invite created" close={close}>
      <p>
        Use this code with {email} in a separate browser profile. It is shown
        only here.
      </p>
      <input
        aria-label="Invite code"
        value={code}
        readOnly
        onFocus={(e) => e.target.select()}
      />
      <button
        onClick={(e) => {
          const button = e.currentTarget;
          navigator.clipboard.writeText(code).then(
            () => (button.textContent = "Copied"),
            () => (button.textContent = "Select the code to copy manually"),
          );
        }}
      >
        Copy code
      </button>
    </Inspector>
  );
}
function Activity({ data }: Props) {
  return (
    <ResourceTable
      items={data.events}
      row={(e) => (
        <>
          <span>
            {e.action} · {e.subject}
            <small>By {e.actor}</small>
          </span>
          <small>{new Date(e.at).toLocaleString()}</small>
        </>
      )}
    />
  );
}
const modules = registry<(props: Props) => ReactNode>([
  {
    id: "people",
    label: "People",
    group: "Workspace",
    required: true,
    render: People,
  },
  { id: "invites", label: "Invites", group: "Workspace", render: Invites },
  { id: "activity", label: "Activity", group: "Monitoring", render: Activity },
  { id: "metrics", label: "Metrics", group: "Monitoring", render: Metrics },
  {
    id: "operations",
    label: "Operations",
    group: "Monitoring",
    render: Operations,
  },
  {
    id: "ci",
    label: "App Kit CI",
    group: "Monitoring",
    render: ({ ci, data }) =>
      data.ci === null ? (
        <p role="status">
          CI history unavailable. Check the worker database, then refresh.
        </p>
      ) : data.ci ? (
        <CIHistory history={data.ci} />
      ) : (
        <Dashboard model={ci} prefix="ci/" />
      ),
  },
  {
    id: "releases",
    label: "Releases",
    group: "Monitoring",
    render: ({ releases }) => <Releases model={releases} />,
  },
  {
    id: "identity",
    label: "Identity Studio",
    group: "Customize",
    render: IdentityStudio,
  },
  {
    id: "modules",
    label: "Module Studio",
    group: "Customize",
    required: true,
    render: (props): ReactNode => (
      <ModuleStudio {...props} entries={modules.list()} />
    ),
  },
]);
function Console({
  me,
  view,
  ...props
}: {
  me: User;
  view: string;
  data: Snapshot;
  run: Run;
  busy: boolean;
}) {
  const key = `kit:${me.team}:${me.id}`;
  const heading = useRef<HTMLHeadingElement>(null);
  const [receipt, issued] = useState<Issued>();
  const [settings, set] = useState(() => loadSettings(key)),
    [warning, warn] = useState<"storage" | "conflict">(),
    [revision, resetDrafts] = useState(0);
  const save: Preferences["save"] = async (next) => {
    try {
      // Serialize the comparison and write across tabs sharing this account.
      return await navigator.locks.request(key, () => {
        const saved = JSON.stringify(loadSettings(key));
        const proposed = JSON.stringify(next);
        if (saved !== proposed && saved !== JSON.stringify(settings)) {
          warn("conflict");
          return false;
        }
        if (saved !== proposed) localStorage.setItem(key, proposed);
        set(next);
        warn(undefined);
        return true;
      });
    } catch {
      warn("storage");
      return false;
    }
  };
  const ci = useCI();
  const releases = useReleases();
  const selected = modules.resolve(
      view.startsWith("ci/")
        ? "ci"
        : view.startsWith("releases/")
          ? "releases"
          : view,
    ),
    Panel = selected?.render;
  const visible = modules.list(settings.hidden);
  return (
    <div className="console">
      <nav aria-label="Modules">
        {Array.from(new Set(visible.map((m) => m.group)), (group) => (
          <div key={group}>
            <small>{group}</small>
            {visible
              .filter((m) => m.group === group)
              .map((m) => (
                <a
                  key={m.id}
                  href={"#" + m.id}
                  aria-current={m.id === selected?.id ? "page" : undefined}
                >
                  {m.label}
                </a>
              ))}
          </div>
        ))}
      </nav>
      <section className={settings.compact ? "compact" : ""}>
        <header>
          <h1 ref={heading} tabIndex={-1}>
            {selected?.label ?? "Unknown module"}
          </h1>
          <button
            onClick={() => !props.busy && props.run()}
            aria-disabled={props.busy}
          >
            Refresh
          </button>
        </header>
        {warning === "storage" && (
          <p role="alert">
            Cannot save preferences. Allow site storage and try again.
          </p>
        )}
        {warning === "conflict" && (
          <div role="alert" className="actions">
            Preferences changed in another tab. Reloading discards your unsaved
            studio edits.
            <button
              onClick={() => {
                set(loadSettings(key));
                resetDrafts((n) => n + 1);
                warn(undefined);
                heading.current?.focus();
              }}
            >
              Reload saved preferences
            </button>
          </div>
        )}
        {Panel ? (
          <Panel
            key={view === "identity" || view === "modules" ? revision : 0}
            {...props}
            ci={ci}
            releases={releases}
            account={forAccount(me.id)}
            issued={issued}
            settings={settings}
            team={me.team}
            save={save}
          />
        ) : (
          <a href="#people">Back to People</a>
        )}
        {receipt && (
          <InviteReceipt {...receipt} close={() => issued(undefined)} />
        )}
      </section>
    </div>
  );
}
function App() {
  const [me, user] = useState<User>(),
    [data, snapshot] = useState<Snapshot>(),
    [message, error] = useState(""),
    [refreshError, reportRefresh] = useState(""),
    [busy, setBusy] = useState(false),
    [view, navigate] = useState(location.hash.slice(1) || "people");
  const queue = useRef(Promise.resolve()),
    pending = useRef(0),
    signedIn = useRef(false);
  function run(action?: () => Promise<void>, background = false) {
    if (background && pending.current) return;
    pending.current++;
    if (!background) setBusy(true);
    queue.current = queue.current.then(async () => {
      let failure = "";
      try {
        await action?.();
      } catch (e) {
        failure = e instanceof Error ? e.message : "Action failed";
      }
      try {
        // A sibling tab can switch accounts between the two reads. Never replay the action.
        const { current, state } = await readWorkspace().catch((e) => {
          if (e instanceof ApiError && e.status === 409) return readWorkspace();
          throw e;
        });
        reportRefresh("");
        user(current);
        snapshot(state);
        signedIn.current = true;
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) {
          reportRefresh("");
          if (signedIn.current && action !== api.logout)
            failure = "Session ended. Sign in again.";
          user(undefined);
          snapshot(undefined);
          signedIn.current = false;
        } else {
          reportRefresh(
            action && !failure
              ? "Action saved. Refresh to check the latest state."
              : "Cannot refresh. Try again.",
          );
          if (
            action === api.logout ||
            (e instanceof ApiError && [403, 409].includes(e.status))
          ) {
            user(undefined);
            snapshot(undefined);
          }
        }
      } finally {
        if (failure || !background) error(failure);
        pending.current--;
        if (pending.current === 0) setBusy(false);
      }
    });
  }
  useEffect(() => {
    run();
    const refresh = () => run(undefined, true);
    const route = () => navigate(location.hash.slice(1) || "people");
    window.addEventListener("hashchange", route);
    window.addEventListener("focus", refresh);
    return () => {
      window.removeEventListener("hashchange", route);
      window.removeEventListener("focus", refresh);
    };
  }, []);
  return (
    <>
      <header>
        <strong>
          <AppKitMark size={18} /> App Kit
        </strong>
        {me && (
          <>
            <small>
              {me.team} / {me.role}
            </small>
            <button disabled={busy} onClick={() => run(api.logout)}>
              Sign out
            </button>
          </>
        )}
      </header>
      <main aria-busy={busy}>
        {message && <p role="alert">{message}</p>}
        {refreshError && <p role="alert">{refreshError}</p>}
        <fieldset disabled={busy && !me}>
          {!me ? (
            <SignIn run={run} />
          ) : data ? (
            <Console
              key={me.id}
              me={me}
              view={view}
              data={data}
              run={run}
              busy={busy}
            />
          ) : (
            <article>
              <h1>Access granted</h1>
              <p>
                {me.email} · {me.team}
              </p>
              <button onClick={() => run()}>Check access</button>
            </article>
          )}
        </fieldset>
      </main>
    </>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
