import { createPrivateKey, sign } from "node:crypto";

type Credentials = { issuer: string; keyId: string; pem: Buffer; app: string };
type Resource = { id: string; attributes: Record<string, unknown> };
export function apple(c: Credentials, request = fetch) {
  const key = createPrivateKey(c.pem);
  if (
    !/^\d+$/.test(c.app) ||
    !c.keyId ||
    !c.issuer ||
    key.asymmetricKeyDetails?.namedCurve !== "prime256v1"
  )
    throw Error("Invalid Apple credentials");
  const encode = (x: object) =>
    Buffer.from(JSON.stringify(x)).toString("base64url");
  async function api(path: string, body?: object) {
    const iat = Math.floor(Date.now() / 1000);
    const message =
      encode({ alg: "ES256", kid: c.keyId, typ: "JWT" }) +
      "." +
      encode({ iss: c.issuer, iat, exp: iat + 600, aud: "appstoreconnect-v1" });
    const jwt =
      message +
      "." +
      sign("sha256", Buffer.from(message), {
        key,
        dsaEncoding: "ieee-p1363",
      }).toString("base64url");
    const res = await request(
      "https://api.appstoreconnect.apple.com/v1/" + path,
      {
        redirect: "error",
        signal: AbortSignal.timeout(15000),
        method: body ? "POST" : "GET",
        headers: {
          Authorization: "Bearer " + jwt,
          "Content-Type": "application/json",
        },
        body: body ? JSON.stringify(body) : undefined,
      },
    );
    if (!res.ok) throw Error(`Apple HTTP ${res.status}`);
    if (res.status !== 204) return (await res.json()).data;
  }
  async function list(
    kind: "builds" | "betaGroups",
    id?: string,
  ): Promise<Resource[]> {
    const query = new URLSearchParams({ "filter[app]": c.app, limit: "50" });
    if (id) query.set("filter[id]", id);
    if (kind === "builds") {
      query.set("sort", "-uploadedDate");
      query.set("filter[preReleaseVersion.platform]", "IOS");
    }
    return api(kind + "?" + query);
  }
  const app = async () => {
    const a: Resource = await api("apps/" + c.app);
    return { id: a.id, name: a.attributes.name, bundle: a.attributes.bundleId };
  };
  return {
    app,
    async status() {
      const [application, builds, groups] = await Promise.all([
        app(),
        list("builds"),
        list("betaGroups"),
      ]);
      return {
        app: application,
        builds: builds.map(({ id, attributes: a }) => ({
          id,
          number: a.version,
          state: a.processingState,
          expired: a.expired,
          uploaded: a.uploadedDate,
        })),
        groups: groups.map(({ id, attributes: a }) => ({
          id,
          name: a.name,
          internal: a.isInternalGroup,
          automatic: a.hasAccessToAllBuilds,
        })),
      };
    },
    async distribute(build: string, group: string) {
      if (![build, group].every((v) => /^[a-z0-9-]+$/i.test(v)))
        throw Error("Invalid resource ID");
      const [builds, groups] = await Promise.all([
        list("builds", build),
        list("betaGroups", group),
      ]);
      const b = builds.find((r) => r.id === build)?.attributes,
        g = groups.find((r) => r.id === group)?.attributes;
      if (
        b?.processingState !== "VALID" ||
        b.expired !== false ||
        g?.isInternalGroup !== true ||
        g.hasAccessToAllBuilds !== false
      )
        throw Error(
          "Requires a valid unexpired iOS build and manual internal group for this app",
        );
      await api(`betaGroups/${group}/relationships/builds`, {
        data: [{ type: "builds", id: build }],
      });
    },
  };
}
