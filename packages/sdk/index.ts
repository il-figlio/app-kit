export type User = {
  id: number;
  team: string;
  email: string;
  role: "Member" | "Admin";
};
export type Member = Omit<User, "team"> & { active: 0 | 1 };
export type Invitation = {
  id: number;
  email: string;
  expires: number;
  state: "Pending" | "Expired" | "Revoked" | "Accepted";
};
export type Snapshot = {
  ci?: null | {
    repo: string;
    profile: string;
    github: boolean;
    jobs: {
      id: number;
      sha: string;
      attempt: number;
      status: string;
      created: number;
      started: number | null;
      finished: number | null;
      result: { code: string; files: number; exit: number | null } | null;
      reported: number;
      retryAt: number;
      advice: string | null;
    }[];
  };
  members: Member[];
  invites: Invitation[];
  events: {
    id: number;
    actor: string;
    subject: string;
    action: string;
    at: number;
  }[];
};
export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}
export function client(transport: typeof fetch = fetch) {
  async function request<T = void>(path: string, data?: object): Promise<T> {
    const response = await transport(
      "/v1/" + path,
      data
        ? {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(data),
          }
        : {},
    );
    const result = await response.json().catch(() => {
      throw new ApiError(response.status, "Invalid service response");
    });
    if (!response.ok) throw new ApiError(response.status, result.error);
    return result;
  }
  return {
    demo: (team: string, key: string) => request("demo", { team, key }),
    logout: () => request("logout", {}),
    me: () => request<User>("me"),
    admin: () => request<Snapshot>("admin"),
    invite: (email: string) => request<{ code: string }>("invites", { email }),
    redeem: (email: string, code: string) => request("redeem", { email, code }),
    revoke: (id: number) => request("revoke", { id }),
    access: (id: number, active: boolean) => request("access", { id, active }),
  };
}
export type Module<T> = {
  id: string;
  label: string;
  group: string;
  required?: boolean;
  render: T;
};
export function registry<T extends Function>(entries: Module<T>[]) {
  const byId = new Map<string, Module<T>>();
  for (const entry of entries) {
    if (
      !/^[a-z][a-z0-9-]*$/.test(entry.id) ||
      byId.has(entry.id) ||
      !entry.label.trim() ||
      !entry.group.trim() ||
      typeof entry.render !== "function"
    )
      throw Error("Invalid or duplicate module: " + entry.id);
    byId.set(entry.id, Object.freeze({ ...entry }));
  }
  return {
    resolve: (id: string) => byId.get(id),
    list: (hidden: readonly string[] = []) =>
      [...byId.values()].filter((m) => m.required || !hidden.includes(m.id)),
  };
}
