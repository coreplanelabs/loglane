import { expect, test } from "bun:test";
import { createApiKey, listApiKeys } from "@loglane/store/api-keys";
import { PermissionScopes } from "@loglane/store/permissions";
import { app } from "../app";
import type { Bindings } from "../bindings";
import { sentEvents, testCtx, testEnv, testMember } from "../test-env";
import { newUserCode, normalizeUserCode, publicStatus, type StoredCliSession, USER_CODE_ALPHABET } from "./cli-sessions";

const memoryKv = () => {
  const store = new Map<string, string>();
  return {
    store,
    kv: {
      get: async (k: string) => store.get(k) ?? null,
      put: async (k: string, v: string) => void store.set(k, v),
      delete: async (k: string) => void store.delete(k),
    } as unknown as KVNamespace,
  };
};
const ORIGIN = "https://logs.example.com";

async function setup(extra: Partial<Bindings> = {}) {
  const { kv, store } = memoryKv();
  const env = testEnv({ KV: kv, ...extra });
  const ada = await testMember(env, app);
  const call = (path: string, init: RequestInit = {}) => app.request(`${ORIGIN}${path}`, init, env, testCtx);
  const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
    call(path, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
  const cookie = ada.cookie;
  const asAda = { cookie, origin: ORIGIN };
  return { env, store, call, post, cookie, asAda, ada, ws: ada.workspace.id };
}

type Started = { deviceCode: string; userCode: string; verificationUrl: string; expiresAt: number; interval: number };

test("user codes are canonical, unambiguous and forgiving to type", () => {
  for (let i = 0; i < 50; i++) {
    const code = newUserCode();
    expect(code).toMatch(/^[A-Z]{4}-[A-Z]{4}$/);
    expect([...code.replace("-", "")].every((ch) => USER_CODE_ALPHABET.includes(ch))).toBe(true);
    expect(normalizeUserCode(code.toLowerCase().replace("-", " "))).toBe(code);
  }
  expect(normalizeUserCode("ABCD-EFGH")).toBeNull(); // vowels are not in the alphabet
  expect(normalizeUserCode("BCDF-GHJ")).toBeNull();
  const base: StoredCliSession = { userCode: "BCDF-GHJK", deviceHash: "h", clientName: "c", createdAt: 0, expiresAt: 100, status: "pending" };
  expect(publicStatus(base, 50)).toBe("pending");
  expect(publicStatus(base, 100)).toBe("expired");
  expect(publicStatus({ ...base, status: "consumed" }, 200)).toBe("approved");
  expect(publicStatus({ ...base, status: "denied" }, 200)).toBe("denied");
});

test("device login: start, pending, approve in a workspace, collect the key once", async () => {
  const { env, post, call, cookie, asAda, store, ada, ws } = await setup({ APP_URL: "https://app.logs.example.com/" });
  const start = await post("/api/v1/cli/sessions", { clientName: "loglane-cli on laptop" });
  expect(start.status).toBe(201);
  const started = (await start.json()) as Started;
  expect(started.deviceCode.length).toBeGreaterThanOrEqual(43);
  expect(started.verificationUrl).toBe(`https://app.logs.example.com/cli/authorize?code=${started.userCode}`);
  expect(started.interval).toBe(2);
  expect(started.expiresAt - Date.now()).toBeGreaterThan(9 * 60_000);
  // The device code itself is never stored.
  expect([...store.keys(), ...store.values()].some((s) => s.includes(started.deviceCode))).toBe(false);

  const pending = await post("/api/v1/cli/sessions/token", { deviceCode: started.deviceCode });
  expect(pending.status).toBe(428);
  expect(((await pending.json()) as { data: { code: string } }).data.code).toBe("authorization_pending");

  expect((await call(`/api/v1/cli/sessions/${started.userCode}`)).status).toBe(401);
  const view = await call(`/api/v1/cli/sessions/${started.userCode.toLowerCase()}`, { headers: { cookie } });
  expect(await view.json()).toMatchObject({ userCode: started.userCode, clientName: "loglane-cli on laptop", status: "pending" });

  expect((await post(`/api/v1/cli/sessions/${started.userCode}/approve`, { workspaceId: ws }, asAda)).status).toBe(200);
  expect((await post(`/api/v1/cli/sessions/${started.userCode}/deny`, {}, asAda)).status).toBe(409);

  const collected = await post("/api/v1/cli/sessions/token", { deviceCode: started.deviceCode });
  expect(collected.status).toBe(200);
  const key = (await collected.json()) as { apiKey: string; keyId: string; name: string; workspaceId: string; workspaceSlug: string; workspaceName: string };
  expect(key.apiKey.startsWith("llk_")).toBe(true);
  expect(key).toMatchObject({ name: "CLI (loglane-cli on laptop)", workspaceId: ws, workspaceSlug: ada.workspace.slug, workspaceName: ada.workspace.name });
  // Owned by the person who approved, in that workspace, with their scopes.
  const [minted] = await listApiKeys(env, { workspaceId: ws });
  expect(minted).toMatchObject({ id: key.keyId, ownerId: ada.user.id, createdBy: ada.user.id });
  expect(minted?.scopes).toContain(PermissionScopes.API_KEYS_WRITE);

  // Single use.
  const again = await post("/api/v1/cli/sessions/token", { deviceCode: started.deviceCode });
  expect(again.status).toBe(410);
  expect(((await again.json()) as { data: { code: string } }).data.code).toBe("expired_token");

  // The minted key works on the API, in its workspace.
  expect((await call(`/api/v1/workspaces/${ws}`, { headers: { authorization: `Bearer ${key.apiKey}` } })).status).toBe(200);
});

test("an approval can name the key, and a denial is reported to the CLI", async () => {
  const { post, asAda, ws } = await setup();
  const a = (await (await post("/api/v1/cli/sessions", {})).json()) as Started;
  expect(a.verificationUrl.startsWith(`${ORIGIN}/cli/authorize?code=`)).toBe(true);
  await post(`/api/v1/cli/sessions/${a.userCode}/approve`, { workspaceId: ws, name: "My laptop" }, asAda);
  expect(((await (await post("/api/v1/cli/sessions/token", { deviceCode: a.deviceCode })).json()) as { name: string }).name).toBe("My laptop");

  const b = (await (await post("/api/v1/cli/sessions", {})).json()) as Started;
  expect((await post(`/api/v1/cli/sessions/${b.userCode}/deny`, {}, asAda)).status).toBe(200);
  const denied = await post("/api/v1/cli/sessions/token", { deviceCode: b.deviceCode });
  expect(denied.status).toBe(403);
  expect(((await denied.json()) as { data: { code: string } }).data.code).toBe("access_denied");
});

test("approving needs a workspace you belong to, with api_keys:write", async () => {
  const { env, post, asAda, ada } = await setup();
  const bob = await testMember(env, app, { email: "bob@example.com", name: "Bob" });
  const started = (await (await post("/api/v1/cli/sessions", {})).json()) as Started;
  expect((await post(`/api/v1/cli/sessions/${started.userCode}/approve`, {}, asAda)).status).toBe(403);
  const foreign = await post(`/api/v1/cli/sessions/${started.userCode}/approve`, { workspaceId: bob.workspace.id }, asAda);
  expect(foreign.status).toBe(403);
  expect(((await foreign.json()) as { message: string }).message).toBe("Workspace not found");
  // Still pending: a refused approval changes nothing.
  expect((await post("/api/v1/cli/sessions/token", { deviceCode: started.deviceCode })).status).toBe(428);
  expect((await post(`/api/v1/cli/sessions/${started.userCode}/approve`, { workspaceId: ada.workspace.id }, asAda)).status).toBe(200);
});

test("unknown and expired logins answer 410, and API keys cannot approve", async () => {
  const { env, post, call, cookie, asAda, store, ada, ws } = await setup();
  expect((await post("/api/v1/cli/sessions/token", { deviceCode: "nope" })).status).toBe(410);
  const started = (await (await post("/api/v1/cli/sessions", {})).json()) as Started;

  const { secret } = await createApiKey(env, { workspaceId: ws, ownerId: ada.user.id, name: "agent", scopes: [PermissionScopes.API_KEYS_WRITE] });
  const bearer = { authorization: `Bearer ${secret}` };
  expect((await call(`/api/v1/cli/sessions/${started.userCode}`, { headers: bearer })).status).toBe(403);
  expect((await post(`/api/v1/cli/sessions/${started.userCode}/approve`, { workspaceId: ws }, bearer)).status).toBe(403);
  expect((await call("/api/v1/cli/sessions/BCDF-GHJK", { headers: { cookie } })).status).toBe(404);

  const key = `cli-session:${started.userCode}`;
  store.set(key, JSON.stringify({ ...JSON.parse(store.get(key) as string), expiresAt: Date.now() - 1 }));
  expect((await post(`/api/v1/cli/sessions/${started.userCode}/approve`, { workspaceId: ws }, asAda)).status).toBe(410);
  expect((await post("/api/v1/cli/sessions/token", { deviceCode: started.deviceCode })).status).toBe(410);
});

test("starting and polling are rate limited when a limiter is bound", async () => {
  const refuse = { limit: async () => ({ success: false }) } as unknown as RateLimit;
  const { post } = await setup({ LOGIN_RATE_LIMITER: refuse, SHARE_RATE_LIMITER: refuse });
  expect((await post("/api/v1/cli/sessions", {})).status).toBe(429);
  expect((await post("/api/v1/cli/sessions/token", { deviceCode: "x" })).status).toBe(429);
});

test("a device login is internal events, with neither code nor the key in them", async () => {
  const { env, post, asAda, ws, ada } = await setup();
  const a = (await (await post("/api/v1/cli/sessions", { clientName: "laptop" })).json()) as Started;
  await post(`/api/v1/cli/sessions/${a.userCode}/approve`, { workspaceId: ws }, asAda);
  const key = (await (await post("/api/v1/cli/sessions/token", { deviceCode: a.deviceCode })).json()) as { apiKey: string; keyId: string };
  const b = (await (await post("/api/v1/cli/sessions", {})).json()) as Started;
  await post(`/api/v1/cli/sessions/${b.userCode}/deny`, {}, asAda);

  const events = await sentEvents(env, "cli_session.created", "cli_session.approved", "cli_session.token_issued", "cli_session.denied", "api_key.created");
  expect(events.map((event) => event.type)).toEqual([
    "cli_session.created",
    "cli_session.approved",
    "cli_session.token_issued",
    "api_key.created",
    "cli_session.created",
    "cli_session.denied",
  ]);
  expect(events[0]).toMatchObject({ origin: "cli", workspaceId: "", actor: { type: "anonymous" }, data: { clientName: "laptop" } });
  expect(events[1]).toMatchObject({ workspaceId: ws, actor: { type: "user", id: ada.user.id } });
  expect(events[2]).toMatchObject({ origin: "cli", workspaceId: ws, actor: { type: "user", id: ada.user.id }, data: { apiKeyId: key.keyId } });
  // One login, one resource id across its events.
  expect(new Set(events.slice(0, 3).map((event) => event.resource.id)).size).toBe(1);
  const serialized = JSON.stringify(events);
  for (const secret of [a.deviceCode, a.userCode, b.deviceCode, b.userCode, key.apiKey]) expect(serialized).not.toContain(secret);
});
