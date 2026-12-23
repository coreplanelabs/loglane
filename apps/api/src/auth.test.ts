import { expect, spyOn, test } from "bun:test";
import { createApiKey } from "@loglane/store/api-keys";
import { createTelemetryToken } from "@loglane/store/telemetry-tokens";
import { createUser, getUserByEmail } from "@loglane/store/users";
import { app } from "./app";
import { authenticate, consumeEmailCode, generateEmailCode, generateSessionToken, hashPassword, issueEmailCode, passwordProblem, verifyPassword } from "./auth";
import type { Bindings } from "./bindings";
import { safeRedirect } from "./routes/auth";
import { sentEvents, testCtx as ctx, testEnv, testMember } from "./test-env";

const ORIGIN = "https://logs.example.com";

// An env whose EMAIL binding keeps what it was asked to send, so a test can read the code.
function setup(vars: Partial<Bindings> = {}) {
  const sent: Array<{ to: string[]; subject: string; text: string }> = [];
  const env = testEnv({ EMAIL: { send: async (message: never) => void sent.push(message) } as unknown as SendEmail, ...vars });
  const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
    app.request(`${ORIGIN}${path}`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) }, env, ctx);
  const get = (path: string, headers: Record<string, string> = {}) => app.request(`${ORIGIN}${path}`, { headers }, env, ctx);
  const lastCode = () => /\b(\d{6})\b/.exec(sent.at(-1)?.text ?? "")?.[1] as string;
  return { env, sent, post, get, lastCode };
}
const cookieOf = (res: Response) => (res.headers.get("set-cookie") ?? "").split(";")[0] as string;
const PASSWORD = "Correct-horse-1";

test("passwords are hashed with PBKDF2 and checked in constant time", async () => {
  const hash = await hashPassword(PASSWORD);
  expect(hash.startsWith("pbkdf2-sha256$100000$")).toBe(true);
  expect(await verifyPassword(PASSWORD, hash)).toBe(true);
  expect(await verifyPassword("wrong", hash)).toBe(false);
  expect(await verifyPassword(PASSWORD, null)).toBe(false);
});

test("a password needs 8 characters with both cases, a number and a symbol", () => {
  expect(passwordProblem("short")).not.toBeNull();
  expect(passwordProblem("alllowercase1!")).not.toBeNull();
  expect(passwordProblem("NoNumbers!!")).not.toBeNull();
  expect(passwordProblem(PASSWORD)).toBeNull();
});

test("session tokens are 32 base32 characters and email codes 6 digits", () => {
  expect(generateSessionToken()).toMatch(/^[a-z2-7]{32}$/);
  expect(generateEmailCode()).toMatch(/^\d{6}$/);
});

test("signing up sends a code, and the code verifies the address and signs in", async () => {
  const { env, sent, post, get, lastCode } = setup();
  const signup = await post("/api/auth/signup", { email: "Ada@Example.com", password: PASSWORD });
  expect(signup.status).toBe(202);
  expect(signup.headers.get("set-cookie")).toBeNull();
  expect(sent[0]?.to).toEqual(["ada@example.com"]);

  // Unverified, the password does not sign in, and a new code is sent.
  const early = await post("/api/auth/login", { email: "ada@example.com", password: PASSWORD });
  expect(early.status).toBe(403);
  expect(await early.json()).toMatchObject({ reason: "email_not_verified" });
  expect(sent).toHaveLength(2);

  expect((await post("/api/auth/verify-email", { email: "ada@example.com", code: "000000" === lastCode() ? "111111" : "000000" })).status).toBe(400);
  const verified = await post("/api/auth/verify-email", { email: "ada@example.com", code: lastCode() });
  expect(verified.status).toBe(200);
  const cookie = cookieOf(verified);
  expect(cookie.startsWith("loglane_session=")).toBe(true);
  expect(verified.headers.get("set-cookie")).toContain("HttpOnly");

  const session = (await (await get("/api/auth/session", { cookie })).json()) as { authenticated: boolean; user: { email: string; name: string } };
  expect(session).toMatchObject({ authenticated: true, user: { email: "ada@example.com", name: "Ada" } });
  expect((await getUserByEmail(env, "ada@example.com"))?.emailVerified).toBe(true);
});

test("an agent signs someone up and creates their only workspace, with its API key", async () => {
  const { env, post, get, lastCode } = setup();
  const account = { email: "ada@example.com", password: PASSWORD, createWorkspace: false };
  await post("/api/auth/signup", account);
  const verified = await post("/api/auth/verify-email", { email: account.email, code: lastCode(), createWorkspace: false });
  expect(await verified.json()).toMatchObject({ authenticated: true, landing: { kind: "none" } });
  const cookie = cookieOf(verified);
  const created = (await (await post("/api/v1/workspaces", { name: "Acme Corp" }, { cookie })).json()) as { id: string; apiKey: string };
  expect((await authenticate(new Request(ORIGIN, { headers: { authorization: `Bearer ${created.apiKey}` } }), env))?.method).toBe("api-key");
  const list = (await (await get("/api/v1/workspaces", { cookie })).json()) as { workspaces: Array<{ id: string }> };
  expect(list.workspaces.map((w) => w.id)).toEqual([created.id]);
});

test("someone whose agent stopped before creating a workspace gets one at their next sign-in", async () => {
  const { post, lastCode } = setup();
  await post("/api/auth/signup", { email: "ada@example.com", password: PASSWORD });
  await post("/api/auth/verify-email", { email: "ada@example.com", code: lastCode(), createWorkspace: false });
  expect(await (await post("/api/auth/login", { email: "ada@example.com", password: PASSWORD })).json()).toMatchObject({ landing: { kind: "created" } });
});

test("login takes the right password only, and logout ends the session", async () => {
  const { post, get, lastCode } = setup();
  await post("/api/auth/signup", { email: "ada@example.com", password: PASSWORD });
  await post("/api/auth/verify-email", { email: "ada@example.com", code: lastCode() });

  expect((await post("/api/auth/login", { email: "ada@example.com", password: "Wrong-pass-1" })).status).toBe(401);
  expect((await post("/api/auth/login", { email: "nobody@example.com", password: PASSWORD })).status).toBe(401);
  const login = await post("/api/auth/login", { email: "ADA@example.com", password: PASSWORD });
  expect(login.status).toBe(200);
  const cookie = cookieOf(login);
  expect((await get("/api/v1/workspaces", { cookie })).status).toBe(200);

  await post("/api/auth/logout", {}, { cookie });
  expect((await get("/api/v1/workspaces", { cookie })).status).toBe(401);
});

test("signing up twice with another password is refused; with the same one signs in", async () => {
  const { post, lastCode } = setup();
  await post("/api/auth/signup", { email: "ada@example.com", password: PASSWORD });
  await post("/api/auth/verify-email", { email: "ada@example.com", code: lastCode() });
  expect((await post("/api/auth/signup", { email: "ada@example.com", password: "Other-pass-2" })).status).toBe(409);
  const again = await post("/api/auth/signup", { email: "ada@example.com", password: PASSWORD });
  expect(again.status).toBe(200);
  expect(cookieOf(again).startsWith("loglane_session=")).toBe(true);
});

test("a reset code sets a new password and signs out other sessions", async () => {
  const { post, get, sent, lastCode } = setup();
  await post("/api/auth/signup", { email: "ada@example.com", password: PASSWORD });
  const first = cookieOf(await post("/api/auth/verify-email", { email: "ada@example.com", code: lastCode() }));

  expect((await post("/api/auth/forgot-password", { email: "nobody@example.com" })).status).toBe(202);
  const count = sent.length;
  expect((await post("/api/auth/forgot-password", { email: "ada@example.com" })).status).toBe(202);
  expect(sent).toHaveLength(count + 1);
  expect(sent.at(-1)?.subject).toContain("reset");

  expect((await post("/api/auth/reset-password", { email: "ada@example.com", code: lastCode(), password: "weak" })).status).toBe(400);
  const reset = await post("/api/auth/reset-password", { email: "ada@example.com", code: lastCode(), password: "New-password-3" });
  expect(reset.status).toBe(200);
  expect((await get("/api/v1/workspaces", { cookie: first })).status).toBe(401);
  expect((await post("/api/auth/login", { email: "ada@example.com", password: "New-password-3" })).status).toBe(200);
});

test("a code is used once, and dies after five wrong guesses", async () => {
  const { env, post } = setup();
  await post("/api/auth/signup", { email: "ada@example.com", password: PASSWORD });
  const user = (await getUserByEmail(env, "ada@example.com")) as { id: string };
  const code = await issueEmailCode(env, user.id, "verify");
  expect(await consumeEmailCode(env, user.id, "verify", code)).toBe(true);
  expect(await consumeEmailCode(env, user.id, "verify", code)).toBe(false);

  const next = await issueEmailCode(env, user.id, "verify");
  const wrong = next === "000000" ? "111111" : "000000";
  for (let i = 0; i < 5; i++) expect(await consumeEmailCode(env, user.id, "verify", wrong)).toBe(false);
  expect(await consumeEmailCode(env, user.id, "verify", next)).toBe(false);
});

test("an API key authenticates as the person who made it; an ingest token or a stranger's cookie does not", async () => {
  const { env } = setup();
  const ada = await testMember(env, app);
  const { secret, apiKey } = await createApiKey(env, { workspaceId: ada.workspace.id, ownerId: ada.user.id, name: "ci", scopes: ["telemetry:read"] });
  const withKey = new Request(ORIGIN, { headers: { authorization: `Bearer ${secret}` } });
  expect(await authenticate(withKey, env)).toMatchObject({ method: "api-key", user: { id: ada.user.id }, apiKey: { id: apiKey.id, workspaceId: ada.workspace.id } });
  const ingest = await createTelemetryToken(env, { workspaceId: ada.workspace.id, name: "prod", createdBy: ada.user.id });
  expect(await authenticate(new Request(ORIGIN, { headers: { authorization: `Bearer ${ingest.secret}` } }), env)).toBeNull();
  expect(await authenticate(new Request(ORIGIN, { headers: { cookie: "loglane_session=made-up" } }), env)).toBeNull();
});

test("the session carries the legal links only when both are set", async () => {
  const legal = async (env: Parameters<typeof setup>[0]) => ((await (await setup(env).get("/api/auth/session")).json()) as { legal?: unknown }).legal;
  const TERMS_URL = "https://example.com/terms";
  const PRIVACY_URL = "https://example.com/privacy";
  expect(await legal({ TERMS_URL })).toBeUndefined();
  expect(await legal({ TERMS_URL, PRIVACY_URL })).toEqual({ termsUrl: TERMS_URL, privacyUrl: PRIVACY_URL });
});

test("the session lists the configured providers, and OAuth start redirects to the provider with a state", async () => {
  const { get } = setup({ GITHUB_CLIENT_ID: "gh-id", GITHUB_CLIENT_SECRET: "gh-secret" });
  const session = (await (await get("/api/auth/session")).json()) as { authenticated: boolean; providers: unknown };
  expect(session).toEqual({ authenticated: false, method: null, user: null, providers: { github: true, google: false, email: true } } as never);

  const start = await get("/api/auth/github?redirect=/explore");
  expect(start.status).toBe(302);
  const url = new URL(start.headers.get("location") as string);
  expect(url.origin).toBe("https://github.com");
  expect(url.searchParams.get("redirect_uri")).toBe("https://logs.example.com/api/auth/github/callback");
  expect(url.searchParams.get("state")).toBeTruthy();

  const google = await get("/api/auth/google");
  expect(google.headers.get("location")).toBe("/login?error=oauth_not_configured");
  const stateCookie = start.headers.get("set-cookie") ?? "";
  expect(stateCookie).toContain(`loglane_oauth_state=${url.searchParams.get("state")}`);
  expect(stateCookie).toContain("HttpOnly; SameSite=Lax");
  const stale = await get("/api/auth/github/callback?code=x&state=unknown");
  expect(stale.headers.get("location")).toBe("/login?error=oauth_expired");
});

test("redirects after sign-in stay in the app", () => {
  expect(safeRedirect("/explore?q=1")).toBe("/explore?q=1");
  expect(safeRedirect("//evil.com")).toBe("/");
  expect(safeRedirect("https://evil.com")).toBe("/");
  expect(safeRedirect(undefined)).toBe("/");
  // A browser drops the tab and reads the backslash as a slash.
  for (const sneaky of ["/\t/evil.com", "/\n/evil.com", "/\\evil.com", "/\t\\evil.com", "/.//evil.com"]) expect(safeRedirect(sneaky)).toBe("/");
});

test("signing up, failing and succeeding to sign in, and signing out are internal events, with no password or code in them", async () => {
  const { env, post, sent, lastCode } = setup();
  await post("/api/auth/signup", { email: "ada@example.com", password: PASSWORD });
  await post("/api/auth/verify-email", { email: "ada@example.com", code: lastCode() });
  await post("/api/auth/login", { email: "ada@example.com", password: "Wrong-pass-1" });
  await post("/api/auth/login", { email: "nobody@example.com", password: PASSWORD });
  const login = await post("/api/auth/login", { email: "ada@example.com", password: PASSWORD });
  const cookie = cookieOf(login);
  await post("/api/auth/logout", {}, { cookie });

  const user = await getUserByEmail(env, "ada@example.com");
  const events = await sentEvents(env);
  const types: string[] = events.map((event) => event.type);
  for (const type of [
    "user.created",
    "user.verification_code_sent",
    "user.email_verified",
    "workspace.created",
    "workspace_member.created",
    "session.created",
    "user.logged_in",
    "user.login_failed",
    "session.deleted",
    "user.logged_out",
  ]) {
    expect(types).toContain(type);
  }
  expect(events.find((event) => event.type === "user.created")).toMatchObject({
    origin: "web",
    actor: { type: "user", id: user?.id },
    resource: { type: "user", id: user?.id },
    data: { method: "email" },
  });
  const failures = events.filter((event) => event.type === "user.login_failed");
  expect(failures.map((event) => [event.data.reason, event.resource.id, event.workspaceId])).toEqual([
    ["wrong_password", user?.id, ""],
    ["unknown_email", "unknown", ""],
  ]);
  // A sign-in lands in a workspace: its events belong to it.
  const loggedIn = events.filter((event) => event.type === "user.logged_in");
  expect(loggedIn).toHaveLength(2);
  expect(loggedIn[0]?.workspaceId).toStartWith("ws_");
  expect(events.find((event) => event.type === "workspace.created")?.data.source).toBe("signup");

  const sessionRef = events.find((event) => event.type === "session.created")?.resource.id ?? "";
  expect(sessionRef).toHaveLength(12);
  const token = cookie.split("=")[1] as string;
  const serialized = JSON.stringify(events);
  for (const secret of [PASSWORD, token, ...sent.map((mail) => /\b(\d{6})\b/.exec(mail.text)?.[1] ?? "")].filter(Boolean)) expect(serialized).not.toContain(secret);
  expect(serialized).not.toContain("pbkdf2");
});

test("a reset is requested and done as internal events", async () => {
  const { env, post, lastCode } = setup();
  await post("/api/auth/signup", { email: "ada@example.com", password: PASSWORD });
  await post("/api/auth/verify-email", { email: "ada@example.com", code: lastCode() });
  await post("/api/auth/forgot-password", { email: "ada@example.com" });
  await post("/api/auth/reset-password", { email: "ada@example.com", code: lastCode(), password: "Another-pass-2" });
  const events = await sentEvents(env, "user.password_reset_requested", "user.password_reset");
  expect(events.map((event) => event.type)).toEqual(["user.password_reset_requested", "user.password_reset"]);
  expect(JSON.stringify(events)).not.toContain("Another-pass-2");
});

// GitHub, answering for one person with a verified address.
function fakeGithub(email: string) {
  return spyOn(globalThis, "fetch").mockImplementation((async (input: RequestInfo | URL) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.includes("access_token")) return Response.json({ access_token: "gho_test", token_type: "bearer", scope: "user:email" });
    if (url.endsWith("/user/emails")) return Response.json([{ email, primary: true, verified: true }]);
    return Response.json({ id: 42, login: "ada", name: "Ada", avatar_url: null, email });
  }) as typeof fetch);
}

test("an OAuth callback works only in the browser that started the sign-in", async () => {
  const { get } = setup({ GITHUB_CLIENT_ID: "gh-id", GITHUB_CLIENT_SECRET: "gh-secret" });
  const github = fakeGithub("mallory@example.com");
  try {
    const start = await get("/api/auth/github");
    const state = new URL(start.headers.get("location") as string).searchParams.get("state");
    const callback = `/api/auth/github/callback?code=x&state=${state}`;
    const victim = await get(callback);
    expect(victim.headers.get("location")).toBe("/login?error=oauth_expired");
    expect(victim.headers.get("set-cookie") ?? "").not.toContain("loglane_session=");
    const other = await get(callback, { cookie: "loglane_oauth_state=another" });
    expect(other.headers.get("location")).toBe("/login?error=oauth_expired");
    const same = await get(callback, { cookie: cookieOf(start) });
    expect(same.headers.getSetCookie().some((cookie) => cookie.startsWith("loglane_session="))).toBe(true);
    expect(same.headers.getSetCookie().some((cookie) => cookie.startsWith("loglane_oauth_state=;") && cookie.includes("Max-Age=0"))).toBe(true);
  } finally {
    github.mockRestore();
  }
});

test("signing in with a provider takes over an unverified account without the password someone else set on it", async () => {
  const { env, post, get } = setup({ GITHUB_CLIENT_ID: "gh-id", GITHUB_CLIENT_SECRET: "gh-secret" });
  await post("/api/auth/signup", { email: "ada@example.com", password: PASSWORD });
  const github = fakeGithub("ada@example.com");
  try {
    const start = await get("/api/auth/github");
    const state = new URL(start.headers.get("location") as string).searchParams.get("state");
    await get(`/api/auth/github/callback?code=x&state=${state}`, { cookie: cookieOf(start) });
  } finally {
    github.mockRestore();
  }
  expect(await getUserByEmail(env, "ada@example.com")).toMatchObject({ emailVerified: true, githubId: "42", hasPassword: false });
  const events = await sentEvents(env, "user.identity_linked", "user.email_verified");
  expect(events.map((event) => event.type)).toEqual(["user.identity_linked", "user.email_verified"]);
  expect((await post("/api/auth/login", { email: "ada@example.com", password: PASSWORD })).status).toBe(401);
});

test("signing in with a provider keeps the password of a verified account", async () => {
  const { env, post, get } = setup({ GITHUB_CLIENT_ID: "gh-id", GITHUB_CLIENT_SECRET: "gh-secret" });
  await createUser(env, { email: "ada@example.com", source: "email", emailVerified: true, name: "Ada", password: await hashPassword(PASSWORD) });
  const github = fakeGithub("ada@example.com");
  try {
    const start = await get("/api/auth/github");
    const state = new URL(start.headers.get("location") as string).searchParams.get("state");
    await get(`/api/auth/github/callback?code=x&state=${state}`, { cookie: cookieOf(start) });
  } finally {
    github.mockRestore();
  }
  expect((await post("/api/auth/login", { email: "ada@example.com", password: PASSWORD })).status).toBe(200);
  expect((await sentEvents(env, "user.identity_linked", "user.email_verified")).map((event) => event.type)).toEqual(["user.identity_linked"]);
});

test("a password reset verifies an address that was not verified yet, and says so once", async () => {
  const { env, post, lastCode } = setup();
  await post("/api/auth/signup", { email: "ada@example.com", password: PASSWORD });
  for (const password of ["Another-pass-2", "Another-pass-3"]) {
    await post("/api/auth/forgot-password", { email: "ada@example.com" });
    expect((await post("/api/auth/reset-password", { email: "ada@example.com", code: lastCode(), password })).status).toBe(200);
  }
  expect(await sentEvents(env, "user.email_verified")).toHaveLength(1);
});
