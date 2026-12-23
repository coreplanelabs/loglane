import { nameFromEmail } from "@loglane/core";
import * as logger from "@loglane/core/logger";
import { createUser, getPasswordHash, getUserByEmail, getUserByProvider, normalizeEmail, updateUser, deleteUserSessions, type User } from "@loglane/store/users";
import { decodeIdToken, GitHub, Google, generateCodeVerifier, generateState, OAuth2RequestError } from "arctic";
import type { Context, Hono } from "hono";
import {
  emitSessionActivity,
  authenticateRequest,
  clearedSessionCookie,
  consumeEmailCode,
  createSession,
  endSession,
  hashPassword,
  issueEmailCode,
  passwordProblem,
  publicUser,
  readCookie,
  sessionCookie,
  sessionRef,
  verifyPassword,
} from "../auth";
import type { Actor, InternalEventOrigin, LoginFailure, LoginMethod } from "@loglane/internal-events";
import { emitEvent, emitEvents, type EventInput, requestEventContext } from "../events";
import { sendCodeEmail } from "../auth-emails";
import { type Landing, resolveLanding } from "../domains/workspaces";
import type { Bindings, Variables } from "../bindings";

// Signing in: GitHub and Google OAuth when their client id and secret are set, and an
// email and password whose address is confirmed with a 6-digit code. Anyone can create an account.
//
// OAuth: GET /api/auth/<provider>?redirect=/path sends the browser to the provider, with a state (and for
// Google a PKCE verifier) kept in KV for 10 minutes and in a cookie, so only the browser that started the
// sign-in can finish it. The provider sends it back to /api/auth/<provider>/callback,
// which signs in the user with that provider id, or links the provider to the account with the same email
// when the provider says the email is verified, or creates an account; then redirects to the path. Errors go
// to /login?error=<code>.

type Env = { Bindings: Bindings; Variables: Variables };
type Ctx = Context<Env>;
type Provider = "github" | "google";

const STATE_TTL_SECONDS = 600;
const STATE_COOKIE = "loglane_oauth_state";
const stateCookie = (state: string, maxAge: number, secure: boolean) =>
  `${STATE_COOKIE}=${state}; Path=/api/auth; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? "; Secure" : ""}`;

export type AuthProviders = { github: boolean; google: boolean; email: true };

export function authProviders(env: Bindings): AuthProviders {
  return { github: Boolean(env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET), google: Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET), email: true };
}

function legalLinks(env: Bindings): { termsUrl: string; privacyUrl: string } | undefined {
  return env.TERMS_URL && env.PRIVACY_URL ? { termsUrl: env.TERMS_URL, privacyUrl: env.PRIVACY_URL } : undefined;
}

export function appUrl(env: Pick<Bindings, "APP_URL" | "LOGLANE_DOMAIN">): string {
  return (env.APP_URL ?? `https://${env.LOGLANE_DOMAIN}`).replace(/\/+$/, "");
}

const callbackUrl = (env: Bindings, provider: Provider) => `${appUrl(env)}/api/auth/${provider}/callback`;
const isSecure = (c: Ctx) => new URL(c.req.url).protocol === "https:";

// A path in this app, never another origin: "/explore?q=…" passes, "//evil.com" and "https://…" do not.
export function safeRedirect(value: unknown): string {
  if (typeof value !== "string" || !value.startsWith("/")) return "/";
  // Parsed as a browser would: it drops tabs and newlines and reads a backslash as a slash, so a path that
  // looks local ("/<tab>/evil.com") can still name another host.
  const base = "https://app.invalid";
  let url: URL;
  try {
    url = new URL(value, base);
  } catch {
    return "/";
  }
  if (url.origin !== base || url.pathname.startsWith("//")) return "/";
  return `${url.pathname}${url.search}${url.hash}`;
}

// Cookie-authenticated writes must come from our own origin. SameSite=Lax already keeps the cookie off
// cross-site POSTs; this also covers same-site subdomains.
export function sameOrigin(c: Ctx): boolean {
  const origin = c.req.header("origin");
  return !origin || origin === new URL(c.req.url).origin;
}

async function limited(c: Ctx, ...keys: string[]): Promise<boolean> {
  const limiter = c.env.LOGIN_RATE_LIMITER;
  if (!limiter) return false;
  for (const key of keys) if (!(await limiter.limit({ key })).success) return true;
  return false;
}

const TOO_MANY = { message: "Too many attempts. Wait a minute and try again." };
const ip = (c: Ctx) => c.req.header("cf-connecting-ip") ?? "unknown";

// Sets the session cookie and works out where the person lands (see resolveLanding): a verified account
// with no workspace gets its first one here, unless the caller asked to create it itself (`createWorkspace: false`).
async function signIn(c: Ctx, user: User, method: LoginMethod, { origin = "web", createFirst }: { origin?: InternalEventOrigin; createFirst?: boolean } = {}): Promise<Landing> {
  const session = await createSession(c.env, user.id);
  c.header("Set-Cookie", sessionCookie(session, isSecure(c)), { append: true });
  const landing = await resolveLanding(c.env, user, { origin, actor: userActor(user), context: requestEventContext(c) }, { createFirst });
  const by = { origin, actor: userActor(user), workspaceId: landing.workspaceId ?? "" } as const;
  void emitEvents(c, [
    {
      ...by,
      type: "session.created",
      resource: { type: "session", id: await sessionRef(session.token) },
      data: { session: { ref: await sessionRef(session.token), expiresAt: session.expiresAt }, userId: user.id, method },
    },
    { ...by, type: "user.logged_in", resource: { type: "user", id: user.id }, data: { user, method } },
  ]);
  return landing;
}

const userActor = (user: Pick<User, "id" | "email" | "name">): Actor => ({ type: "user", id: user.id, email: user.email, name: user.name });

// A sign-in that did not happen. No workspace owns it, so it is shipped for analytics and not audited.
function loginFailed(c: Ctx, method: LoginMethod, reason: LoginFailure, email: string | null, user: User | null, origin: InternalEventOrigin = "web") {
  void emitEvent(c, {
    origin,
    actor: user ? userActor(user) : { type: "anonymous" },
    workspaceId: "",
    type: "user.login_failed",
    resource: { type: "user", id: user?.id ?? "unknown" },
    data: { method, reason, email },
  });
}

// An event about a person's own account, from the sign-in pages.
function accountEvent(c: Ctx, user: User, input: EventInput, origin: InternalEventOrigin = "web") {
  void emitEvent(c, { origin, actor: userActor(user), workspaceId: "", ...input });
}

// Where to send someone after an OAuth sign-in: the page they asked for, or their workspace.
const landingPath = (redirect: string, landing: Landing) => (redirect === "/" && landing.workspaceSlug ? `/${landing.workspaceSlug}` : redirect);

async function sendVerification(c: Ctx, user: User, origin: InternalEventOrigin = "web") {
  const code = await issueEmailCode(c.env, user.id, "verify");
  await sendCodeEmail(c.env, { purpose: "verify", to: user.email, code });
  accountEvent(c, user, { type: "user.verification_code_sent", resource: { type: "user", id: user.id }, data: { user, purpose: "verify", emailed: Boolean(c.env.EMAIL) } }, origin);
}

async function body(c: Ctx): Promise<Record<string, unknown>> {
  return ((await c.req.json().catch(() => ({}))) ?? {}) as Record<string, unknown>;
}

// An agent signing someone up creates their workspace itself, to name it and get its API key.
const wantsWorkspace = (input: Record<string, unknown>) => input.createWorkspace !== false;

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const readEmail = (value: unknown) => (typeof value === "string" && EMAIL_PATTERN.test(value.trim()) && value.length <= 320 ? normalizeEmail(value) : null);

// ---------- OAuth ----------

function client(env: Bindings, provider: Provider): GitHub | Google | null {
  if (!authProviders(env)[provider]) return null;
  return provider === "github"
    ? new GitHub(env.GITHUB_CLIENT_ID as string, env.GITHUB_CLIENT_SECRET as string, callbackUrl(env, "github"))
    : new Google(env.GOOGLE_CLIENT_ID as string, env.GOOGLE_CLIENT_SECRET as string, callbackUrl(env, "google"));
}

type StoredState = { provider: Provider; redirect: string; codeVerifier?: string };
type ProviderProfile = { id: string; email: string | null; emailVerified: boolean; name: string | null; avatarUrl: string | null };

class SignInError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

async function githubProfile(accessToken: string): Promise<ProviderProfile> {
  const headers = { Authorization: `Bearer ${accessToken}`, "User-Agent": "Loglane", Accept: "application/vnd.github+json" };
  const userResponse = await fetch("https://api.github.com/user", { headers });
  if (!userResponse.ok) throw new SignInError("oauth_failed");
  const user = (await userResponse.json()) as { id: number; login: string; name: string | null; email: string | null; avatar_url: string | null };
  const emailsResponse = await fetch("https://api.github.com/user/emails", { headers });
  const emails = emailsResponse.ok ? ((await emailsResponse.json()) as Array<{ email: string; primary: boolean; verified: boolean }>) : [];
  const listed = user.email ? emails.find((item) => item.email.toLowerCase() === user.email?.toLowerCase()) : undefined;
  const chosen = listed ?? emails.find((item) => item.primary && item.verified) ?? emails.find((item) => item.verified);
  return { id: String(user.id), email: chosen?.email ?? user.email, emailVerified: chosen?.verified ?? false, name: user.name ?? user.login, avatarUrl: user.avatar_url };
}

function googleProfile(idToken: string): ProviderProfile {
  const claims = decodeIdToken(idToken) as { sub?: string; email?: string; email_verified?: boolean; name?: string; picture?: string };
  if (!claims.sub) throw new SignInError("oauth_failed");
  return { id: claims.sub, email: claims.email ?? null, emailVerified: claims.email_verified === true, name: claims.name ?? null, avatarUrl: claims.picture ?? null };
}

// The account this provider identity signs in as, linking or creating one as needed, and what that did.
// `verified` is set when it proved the address of an account that already existed.
type ProfileUser = { user: User; change: "created" | "linked" | null; verified?: boolean };
async function userForProfile(env: Bindings, provider: Provider, profile: ProviderProfile): Promise<ProfileUser> {
  const known = await getUserByProvider(env, provider, profile.id);
  if (known) {
    // A provider-made account whose email the provider has since verified can sign in.
    if (!known.emailVerified && profile.emailVerified && profile.email && normalizeEmail(profile.email) === known.email) {
      await updateUser(env, known.id, { emailVerified: true });
      return { user: { ...known, emailVerified: true }, change: null, verified: true };
    }
    return { user: known, change: null };
  }
  if (!profile.email) throw new SignInError("oauth_no_email");
  const existing = await getUserByEmail(env, profile.email);
  if (existing) {
    // Only an email the provider vouches for may take over an account made another way.
    if (!profile.emailVerified) throw new SignInError("oauth_email_unverified");
    const link = provider === "github" ? { githubId: profile.id } : { googleId: profile.id };
    // Whoever made an account that was never verified did not prove the address is theirs, so nothing they set
    // on it may sign in once its owner arrives: not a password, another provider or a session.
    const unproven = existing.emailVerified ? {} : { password: null, githubId: null, googleId: null };
    // A name sign-up took from the address gives way to the provider's own.
    const name = existing.name && existing.name !== nameFromEmail(existing.email) ? existing.name : (profile.name ?? existing.name);
    await updateUser(env, existing.id, { ...unproven, ...link, emailVerified: true, name, avatarUrl: existing.avatarUrl ?? profile.avatarUrl });
    if (existing.emailVerified) return { user: { ...existing, ...link }, change: "linked" };
    await deleteUserSessions(env, existing.id);
    return { user: { ...existing, githubId: null, googleId: null, ...link, emailVerified: true, hasPassword: false }, change: "linked", verified: true };
  }
  const created = await createUser(env, {
    email: profile.email,
    source: provider,
    emailVerified: profile.emailVerified,
    name: profile.name,
    avatarUrl: profile.avatarUrl,
    ...(provider === "github" ? { githubId: profile.id } : { googleId: profile.id }),
  });
  return { user: created, change: "created" };
}

function loginError(c: Ctx, code: string) {
  return c.redirect(`/login?error=${encodeURIComponent(code)}`, 302);
}

async function startOAuth(c: Ctx, provider: Provider) {
  const oauth = client(c.env, provider);
  if (!oauth) return loginError(c, "oauth_not_configured");
  const state = generateState();
  const stored: StoredState = { provider, redirect: safeRedirect(c.req.query("redirect")) };
  let url: URL;
  if (oauth instanceof Google) {
    stored.codeVerifier = generateCodeVerifier();
    url = oauth.createAuthorizationURL(state, stored.codeVerifier, ["openid", "profile", "email"]);
  } else {
    url = oauth.createAuthorizationURL(state, ["read:user", "user:email"]);
  }
  await c.env.KV.put(`oauth-state:${state}`, JSON.stringify(stored), { expirationTtl: STATE_TTL_SECONDS });
  c.header("Set-Cookie", stateCookie(state, STATE_TTL_SECONDS, isSecure(c)), { append: true });
  return c.redirect(url.toString(), 302);
}

async function finishOAuth(c: Ctx, provider: Provider) {
  const oauth = client(c.env, provider);
  if (!oauth) return loginError(c, "oauth_not_configured");
  const code = c.req.query("code");
  const state = c.req.query("state");
  const failed = (reason: LoginFailure, code: string) => {
    loginFailed(c, provider, reason, null, null, "oauth");
    return loginError(c, code);
  };
  if (c.req.query("error")) return failed("oauth_denied", "oauth_cancelled");
  if (!code || !state) return failed("oauth_failed", "oauth_failed");
  // The state must come back to the browser it was given to: a callback link opened by someone else would
  // sign them in to the account of whoever made the link.
  if (readCookie(c.req.raw, STATE_COOKIE) !== state) return failed("oauth_failed", "oauth_expired");
  c.header("Set-Cookie", stateCookie("", 0, isSecure(c)), { append: true });
  const key = `oauth-state:${state}`;
  const stored = (await c.env.KV.get(key, "json")) as StoredState | null;
  if (!stored || stored.provider !== provider) return failed("oauth_failed", "oauth_expired");
  await c.env.KV.delete(key);
  try {
    let profile: ProviderProfile;
    if (oauth instanceof Google) {
      const tokens = await oauth.validateAuthorizationCode(code, stored.codeVerifier as string);
      profile = googleProfile(tokens.idToken());
    } else {
      const tokens = await oauth.validateAuthorizationCode(code);
      profile = await githubProfile(tokens.accessToken());
    }
    const { user, change, verified } = await userForProfile(c.env, provider, profile);
    const resource = { type: "user", id: user.id } as const;
    if (change === "created") accountEvent(c, user, { type: "user.created", resource, data: { user, method: provider } }, "oauth");
    if (change === "linked") accountEvent(c, user, { type: "user.identity_linked", resource, data: { user, provider } }, "oauth");
    if (verified) accountEvent(c, user, { type: "user.email_verified", resource, data: { user } }, "oauth");
    if (!user.emailVerified) {
      await sendVerification(c, user, "oauth");
      return c.redirect(`/verify-email?email=${encodeURIComponent(user.email)}&redirect=${encodeURIComponent(stored.redirect)}`, 302);
    }
    const landing = await signIn(c, user, provider, { origin: "oauth" });
    return c.redirect(landingPath(stored.redirect, landing), 302);
  } catch (error) {
    if (error instanceof SignInError) return failed("oauth_failed", error.code);
    if (!(error instanceof OAuth2RequestError)) logger.error("OAuth sign-in failed", { provider }, error);
    return failed("oauth_failed", "oauth_failed");
  }
}

// ---------- routes ----------

export function registerAuthRoutes(app: Hono<Env>) {
  app.get("/api/auth/session", async (c) => {
    const found = await authenticateRequest(c.req.raw, c.env, c.executionCtx);
    if (found?.renewed) {
      c.header("Set-Cookie", sessionCookie(found.renewed, isSecure(c)));
      c.set("principal", found.principal);
      await emitSessionActivity(c, found.renewed);
    }
    const principal = found?.principal ?? null;
    return c.json({
      authenticated: Boolean(principal),
      method: principal?.method ?? null,
      user: principal?.method === "session" ? principal.user : null,
      providers: authProviders(c.env),
      legal: legalLinks(c.env),
    });
  });

  for (const provider of ["github", "google"] as const) {
    app.get(`/api/auth/${provider}`, (c) => startOAuth(c, provider));
    app.get(`/api/auth/${provider}/callback`, (c) => finishOAuth(c, provider));
  }

  // Creates an account and emails a code to verify it. Someone who signs up again with the right password
  // is signed in (verified) or sent a new code (not yet verified).
  app.post("/api/auth/signup", async (c) => {
    if (!sameOrigin(c)) return c.json({ message: "Cross-origin request refused." }, 403);
    const input = await body(c);
    const email = readEmail(input.email);
    const password = typeof input.password === "string" ? input.password : "";
    if (!email) return c.json({ message: "Enter a valid email address." }, 400);
    if (await limited(c, `signup:ip:${ip(c)}`, `email:${email}`)) {
      loginFailed(c, "email", "rate_limited", email, null);
      return c.json(TOO_MANY, 429);
    }
    const problem = passwordProblem(password);
    if (problem) return c.json({ message: problem, field: "password" }, 400);
    const existing = await getUserByEmail(c.env, email);
    if (existing) {
      if (!(await verifyPassword(password, await getPasswordHash(c.env, existing.id)))) {
        loginFailed(c, "email", "wrong_password", email, existing);
        return c.json({ message: "An account with this email already exists. Sign in instead." }, 409);
      }
      if (existing.emailVerified) {
        const landing = await signIn(c, existing, "email", { createFirst: wantsWorkspace(input) });
        return c.json({ authenticated: true, landing });
      }
      await sendVerification(c, existing);
      return c.json({ verify: true, email }, 202);
    }
    const user = await createUser(c.env, { email, source: "email", emailVerified: false, name: nameFromEmail(email), password: await hashPassword(password) });
    accountEvent(c, user, { type: "user.created", resource: { type: "user", id: user.id }, data: { user, method: "email" } });
    await sendVerification(c, user);
    return c.json({ verify: true, email }, 202);
  });

  app.post("/api/auth/login", async (c) => {
    if (!sameOrigin(c)) return c.json({ message: "Cross-origin request refused." }, 403);
    const input = await body(c);
    const email = readEmail(input.email);
    const password = typeof input.password === "string" ? input.password : "";
    if (await limited(c, `login:ip:${ip(c)}`, ...(email ? [`login:email:${email}`] : []))) {
      loginFailed(c, "email", "rate_limited", email, null);
      return c.json(TOO_MANY, 429);
    }
    const user = email ? await getUserByEmail(c.env, email) : null;
    const ok = await verifyPassword(password, user ? await getPasswordHash(c.env, user.id) : null);
    if (!user || !ok) {
      loginFailed(c, "email", user ? "wrong_password" : "unknown_email", email, user);
      return c.json({ message: "Check your email and password, then try again." }, 401);
    }
    if (!user.emailVerified) {
      loginFailed(c, "email", "unverified", email, user);
      await sendVerification(c, user);
      return c.json({ message: "Verify your email address first. We sent you a new code.", reason: "email_not_verified", email: user.email }, 403);
    }
    const landing = await signIn(c, { ...user, emailVerified: true }, "email", { createFirst: wantsWorkspace(input) });
    return c.json({ authenticated: true, user: publicUser(user), landing });
  });

  app.post("/api/auth/verify-email", async (c) => {
    if (!sameOrigin(c)) return c.json({ message: "Cross-origin request refused." }, 403);
    const input = await body(c);
    const email = readEmail(input.email);
    const code = typeof input.code === "string" ? input.code : "";
    if (email && (await limited(c, `email:${email}`))) return c.json(TOO_MANY, 429);
    const user = email ? await getUserByEmail(c.env, email) : null;
    // A wrong code and an unknown email answer the same, so this cannot tell who has an account.
    if (!user || !(await consumeEmailCode(c.env, user.id, "verify", code))) {
      loginFailed(c, user?.source ?? "email", "invalid_code", email, user);
      return c.json({ message: "That code is wrong or has expired." }, 400);
    }
    if (!user.emailVerified) {
      await updateUser(c.env, user.id, { emailVerified: true });
      accountEvent(c, user, { type: "user.email_verified", resource: { type: "user", id: user.id }, data: { user: { ...user, emailVerified: true } } });
    }
    const landing = await signIn(c, { ...user, emailVerified: true }, user.source, { createFirst: wantsWorkspace(input) });
    return c.json({ authenticated: true, user: publicUser(user), landing });
  });

  app.post("/api/auth/resend-code", async (c) => {
    if (!sameOrigin(c)) return c.json({ message: "Cross-origin request refused." }, 403);
    const email = readEmail((await body(c)).email);
    if (!email) return c.json({ message: "Enter a valid email address." }, 400);
    if (await limited(c, `email:${email}`)) return c.json(TOO_MANY, 429);
    const user = await getUserByEmail(c.env, email);
    if (user && !user.emailVerified) await sendVerification(c, user);
    return c.json({ sent: true }, 202);
  });

  app.post("/api/auth/forgot-password", async (c) => {
    if (!sameOrigin(c)) return c.json({ message: "Cross-origin request refused." }, 403);
    const email = readEmail((await body(c)).email);
    if (!email) return c.json({ message: "Enter a valid email address." }, 400);
    if (await limited(c, `email:${email}`, `reset:ip:${ip(c)}`)) return c.json(TOO_MANY, 429);
    const user = await getUserByEmail(c.env, email);
    if (user) {
      const code = await issueEmailCode(c.env, user.id, "reset");
      await sendCodeEmail(c.env, { purpose: "reset", to: user.email, code });
      accountEvent(c, user, { type: "user.password_reset_requested", resource: { type: "user", id: user.id }, data: { user } });
    }
    // The same answer whether or not the account exists.
    return c.json({ sent: true }, 202);
  });

  // Sets a new password with a reset code. The code proves the address, so the account is verified too, and
  // every other session of the account is signed out.
  app.post("/api/auth/reset-password", async (c) => {
    if (!sameOrigin(c)) return c.json({ message: "Cross-origin request refused." }, 403);
    const input = await body(c);
    const email = readEmail(input.email);
    const code = typeof input.code === "string" ? input.code : "";
    const password = typeof input.password === "string" ? input.password : "";
    if (email && (await limited(c, `email:${email}`))) return c.json(TOO_MANY, 429);
    const problem = passwordProblem(password);
    if (problem) return c.json({ message: problem, field: "password" }, 400);
    const user = email ? await getUserByEmail(c.env, email) : null;
    if (!user || !(await consumeEmailCode(c.env, user.id, "reset", code))) {
      loginFailed(c, "email", "invalid_code", email, user);
      return c.json({ message: "That code is wrong or has expired." }, 400);
    }
    // On an account never verified until now, a provider linked earlier was not proven to be this person's.
    const unproven = user.emailVerified ? {} : { githubId: null, googleId: null };
    await updateUser(c.env, user.id, { ...unproven, password: await hashPassword(password), emailVerified: true });
    await deleteUserSessions(c.env, user.id);
    accountEvent(c, user, { type: "user.password_reset", resource: { type: "user", id: user.id }, data: { user: { ...user, emailVerified: true, hasPassword: true } } });
    if (!user.emailVerified) accountEvent(c, user, { type: "user.email_verified", resource: { type: "user", id: user.id }, data: { user: { ...user, emailVerified: true } } });
    const landing = await signIn(c, { ...user, emailVerified: true }, "email");
    return c.json({ authenticated: true, user: publicUser(user), landing });
  });

  // Where a signed-in person should go now, healing an account whose landing never ran:
  // their last workspace, an invite or domain to join, or a new first workspace.
  app.post("/api/auth/landing", async (c) => {
    if (!sameOrigin(c)) return c.json({ message: "Cross-origin request refused." }, 403);
    const found = await authenticateRequest(c.req.raw, c.env, c.executionCtx);
    if (found?.principal.method !== "session") return c.json({ message: "Unauthorized" }, 401);
    const user = await getUserByEmail(c.env, found.principal.user.email);
    if (!user) return c.json({ message: "Unauthorized" }, 401);
    return c.json(await resolveLanding(c.env, user, { origin: "web", actor: userActor(user), context: requestEventContext(c) }));
  });

  app.post("/api/auth/logout", async (c) => {
    const ended = await endSession(c.req.raw, c.env);
    c.header("Set-Cookie", clearedSessionCookie(isSecure(c)));
    if (ended) {
      const by = { origin: "web", actor: { type: "user", id: ended.userId }, workspaceId: "" } as const;
      void emitEvents(c, [
        { ...by, type: "session.deleted", resource: { type: "session", id: ended.ref }, data: { session: { ref: ended.ref, expiresAt: ended.expiresAt }, userId: ended.userId } },
        { ...by, type: "user.logged_out", resource: { type: "user", id: ended.userId }, data: { userId: ended.userId } },
      ]);
    }
    return c.json({ authenticated: false });
  });
}
