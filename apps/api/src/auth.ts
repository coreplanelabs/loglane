import { emitEvent } from "./events";
import { API_KEY_PREFIX, verifyApiKey } from "@loglane/store/api-keys";
import {
  countEmailCodeAttempt,
  createSessionRow,
  deleteEmailCode,
  deleteSession,
  type EmailCodePurpose,
  extendSession,
  getEmailCode,
  getSessionWithUser,
  getUser,
  replaceEmailCode,
  type User,
} from "@loglane/store/users";
import type { Bindings, Principal } from "./bindings";

// Two ways in, checked in this order:
// 1. `Authorization: Bearer llk_…` (or `x-api-key`), an API key created in the UI or minted by `loglane
//    login`. It belongs to one workspace and acts as the person who made it, within its own scopes.
// 2. A user's session cookie, set when they sign in with GitHub, Google or their email and password
//    (routes/auth.ts). Sessions live in D1; the cookie holds a random token and D1 only its SHA-256.

export const SESSION_COOKIE = "loglane_session";
const DAY_MS = 24 * 60 * 60 * 1000;
export const SESSION_TTL_MS = 30 * DAY_MS;
// A session used with less than this left is extended to a full TTL, so someone who uses Loglane stays signed in.
const SESSION_RENEW_MS = 15 * DAY_MS;
const PBKDF2_ITERATIONS = 100_000;

export type Authenticated = { principal: Principal; renewed?: { token: string; expiresAt: number } };

export async function authenticate(request: Request, env: Bindings, ctx?: Pick<ExecutionContext, "waitUntil">): Promise<Principal | null> {
  return (await authenticateRequest(request, env, ctx))?.principal ?? null;
}

// As `authenticate`, and says when the session was extended so the caller can send the cookie again.
export async function authenticateRequest(request: Request, env: Bindings, ctx?: Pick<ExecutionContext, "waitUntil">): Promise<Authenticated | null> {
  const bearer = readBearer(request) ?? request.headers.get("x-api-key");
  if (bearer?.startsWith(API_KEY_PREFIX)) {
    const apiKey = await verifyApiKey(env, bearer, ctx);
    if (!apiKey) return null;
    const owner = await getUser(env, apiKey.ownerId);
    return owner ? { principal: { method: "api-key", user: publicUser(owner), apiKey } } : null;
  }
  const token = readCookie(request, SESSION_COOKIE);
  if (!token) return null;
  const id = await sessionId(token);
  const session = await getSessionWithUser(env, id);
  if (!session?.user.emailVerified) return null;
  const principal: Principal = { method: "session", user: publicUser(session.user) };
  if (session.expiresAt - Date.now() > SESSION_RENEW_MS) return { principal };
  const expiresAt = Date.now() + SESSION_TTL_MS;
  await extendSession(env, id, expiresAt);
  return { principal, renewed: { token, expiresAt } };
}

export const publicUser = (user: User) => ({ id: user.id, email: user.email, name: user.name, avatarUrl: user.avatarUrl });

function readBearer(request: Request): string | null {
  const header = request.headers.get("authorization");
  if (!header) return null;
  const [type, value] = header.split(" ");
  return type?.toLowerCase() === "bearer" && value ? value : null;
}

export function readCookie(request: Request, name: string): string | null {
  const header = request.headers.get("cookie");
  if (!header) return null;
  for (const part of header.split(";")) {
    const index = part.indexOf("=");
    if (index < 0) continue;
    if (part.slice(0, index).trim() === name) return decodeURIComponent(part.slice(index + 1).trim());
  }
  return null;
}

// ---------- sessions ----------

const BASE32 = "abcdefghijklmnopqrstuvwxyz234567";

// 20 random bytes in lowercase base32: 160 bits.
export function generateSessionToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(20));
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += BASE32[(value << (5 - bits)) & 31];
  return out;
}

export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

const sessionId = sha256Hex;

export async function createSession(env: Bindings, userId: string): Promise<{ token: string; expiresAt: number }> {
  const token = generateSessionToken();
  const expiresAt = Date.now() + SESSION_TTL_MS;
  await createSessionRow(env, { id: await sessionId(token), userId, expiresAt });
  return { token, expiresAt };
}

// A session as internal events name it: a prefix of its id (itself a hash of the cookie), never the token.
export async function sessionRef(token: string): Promise<string> {
  return (await sessionId(token)).slice(0, 12);
}

// Ends the request's session, and says whose it was, for the sign-out's internal events.
export async function endSession(request: Request, env: Bindings): Promise<{ ref: string; userId: string; expiresAt: number } | null> {
  const token = readCookie(request, SESSION_COOKIE);
  if (!token) return null;
  const id = await sessionId(token);
  const session = await getSessionWithUser(env, id);
  await deleteSession(env, id);
  return session ? { ref: id.slice(0, 12), userId: session.user.id, expiresAt: session.expiresAt } : null;
}

export function sessionCookie(session: { token: string; expiresAt: number }, secure: boolean): string {
  const maxAge = Math.max(0, Math.floor((session.expiresAt - Date.now()) / 1000));
  return `${SESSION_COOKIE}=${session.token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? "; Secure" : ""}`;
}

export function clearedSessionCookie(secure: boolean): string {
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure ? "; Secure" : ""}`;
}

// ---------- passwords ----------

// At least 8 characters, with a lowercase and an uppercase letter, a number and a symbol.
export function passwordProblem(password: string): string | null {
  if (password.length < 8) return "Use at least 8 characters.";
  if (password.length > 256) return "Use at most 256 characters.";
  if (!/[a-z]/.test(password) || !/[A-Z]/.test(password) || !/[0-9]/.test(password) || !/[^A-Za-z0-9]/.test(password))
    return "Use a lowercase and an uppercase letter, a number and a symbol.";
  return null;
}

// pbkdf2-sha256$<iterations>$<salt hex>$<hash hex>.
export async function hashPassword(password: string, salt: Uint8Array<ArrayBuffer> = crypto.getRandomValues(new Uint8Array(16)), iterations = PBKDF2_ITERATIONS): Promise<string> {
  return `pbkdf2-sha256$${iterations}$${toHex(salt)}$${toHex(await pbkdf2(password, salt, iterations))}`;
}

export async function verifyPassword(password: string, stored: string | null): Promise<boolean> {
  // Without a stored hash a dummy one is checked, so an unknown email takes as long as a wrong password.
  const [scheme, iterations, salt, hash] = (stored ?? DUMMY_HASH).split("$");
  if (scheme !== "pbkdf2-sha256" || !iterations || !salt || !hash) return false;
  const actual = await pbkdf2(password, fromHex(salt), Number(iterations));
  return timingSafeEqual(actual, fromHex(hash)) && stored !== null;
}

const DUMMY_HASH = `pbkdf2-sha256$${PBKDF2_ITERATIONS}$${"00".repeat(16)}$${"00".repeat(32)}`;

async function pbkdf2(password: string, salt: Uint8Array<ArrayBuffer>, iterations: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations }, key, 256));
}

const toHex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
const fromHex = (hex: string) => Uint8Array.from(hex.match(/../g) ?? [], (pair) => Number.parseInt(pair, 16));

function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= (a[i] as number) ^ (b[i] as number);
  return diff === 0;
}

// ---------- email codes ----------

export const EMAIL_CODE_TTL_MS = 15 * 60 * 1000;
// Wrong guesses a code survives; past them it is gone and a new one must be sent.
const EMAIL_CODE_ATTEMPTS = 5;

// Six digits, without the modulo bias of `byte % 10`.
export function generateEmailCode(): string {
  let code = "";
  while (code.length < 6) {
    const [byte] = crypto.getRandomValues(new Uint8Array(1));
    if ((byte as number) < 250) code += String((byte as number) % 10);
  }
  return code;
}

export async function issueEmailCode(env: Bindings, userId: string, purpose: EmailCodePurpose): Promise<string> {
  const code = generateEmailCode();
  await replaceEmailCode(env, { userId, purpose, codeHash: await sha256Hex(`${userId}:${code}`), expiresAt: Date.now() + EMAIL_CODE_TTL_MS });
  return code;
}

// Whether `code` is the user's live code for `purpose`; a right code is used up.
export async function consumeEmailCode(env: Bindings, userId: string, purpose: EmailCodePurpose, code: string): Promise<boolean> {
  const stored = await getEmailCode(env, userId, purpose);
  if (!stored) return false;
  if (stored.codeHash === (await sha256Hex(`${userId}:${code.trim()}`))) {
    await deleteEmailCode(env, stored.id);
    return true;
  }
  if (stored.attempts + 1 >= EMAIL_CODE_ATTEMPTS) await deleteEmailCode(env, stored.id);
  else await countEmailCodeAttempt(env, stored.id, stored.attempts + 1);
  return false;
}

// A session used close to its expiry is extended; that renewal is the session's activity, at most once a day.
export async function emitSessionActivity(c: Parameters<typeof emitEvent>[0], renewed: { token: string; expiresAt: number }): Promise<void> {
  const principal = c.get("principal");
  const user = principal?.user;
  if (!user) return;
  void emitEvent(c, {
    type: "user.session_activity_recorded",
    actor: { type: "user", id: user.id, email: user.email, name: user.name },
    resource: { type: "user", id: user.id },
    data: { session: { ref: await sessionRef(renewed.token), expiresAt: renewed.expiresAt } },
  });
}
