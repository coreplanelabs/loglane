import { emitEvent, emitEvents } from "../events";
import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import type { Context } from "hono";
import * as logger from "@loglane/core/logger";
import { createApiKey } from "@loglane/store/api-keys";
import { sha256Hex } from "@loglane/store/crypto";
import { PermissionScopes } from "@loglane/store/permissions";
import { isAuthorisedForWorkspace } from "../middleware/authorize";
import { zWorkspaceId } from "./openapi";
import type { RouteAuth, RouteEnv } from "./types";

// Device login for the CLI (`loglane login`), after RFC 8628:
// 1. The CLI starts a session (no auth) and gets a secret device code plus a short user code.
// 2. The person opens /cli/authorize?code=<user code> in the browser, signed in, picks a workspace and
//    approves (they need api_keys:write there) or denies.
// 3. The CLI polls with its device code; once approved it gets a fresh API key in that workspace, owned by
//    the person who approved, with their scopes, exactly once, and learns which workspace it is in.
//
// Sessions live in KV with a TTL: `cli-session:<user code>` holds the session and
// `cli-device:<sha256(device code)>` points at it, so the device code itself is never stored.
// KV is eventually consistent and has no compare-and-set, so an approval can take a few seconds to
// reach the poller, and two polls racing the very same instant could each mint a key. Both are
// acceptable for a login that a signed-in person approves by hand.

export const CLI_SESSION_TTL_MS = 10 * 60_000;
export const CLI_POLL_INTERVAL_SECONDS = 2;
// Kept past expiry so a late poll is told `expired_token` rather than meeting a missing session.
const KV_TTL_SECONDS = 20 * 60;
// No vowels and no 0/1/O/I lookalikes: the code cannot spell words and survives being read aloud.
export const USER_CODE_ALPHABET = "BCDFGHJKLMNPQRSTVWXZ";
const USER_CODE_LENGTH = 8;

type StoredStatus = "pending" | "approved" | "denied" | "consumed";
export type CliSessionStatus = "pending" | "approved" | "denied" | "expired";

export interface StoredCliSession {
  userCode: string;
  deviceHash: string;
  clientName: string;
  createdAt: number;
  expiresAt: number;
  status: StoredStatus;
  /** The API key's name, set on approval. */
  name?: string;
  /** The workspace the key is minted in and the person who approved, set on approval. */
  workspaceId?: string;
  userId?: string;
}

const sessionKey = (userCode: string) => `cli-session:${userCode}`;
const deviceKey = (deviceHash: string) => `cli-device:${deviceHash}`;

function base64url(bytes: Uint8Array): string {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function newDeviceCode(): string {
  return base64url(crypto.getRandomValues(new Uint8Array(32)));
}

// "ABCD-EFGH" from the alphabet, without modulo bias: bytes past the last whole multiple are skipped.
export function newUserCode(): string {
  const limit = 256 - (256 % USER_CODE_ALPHABET.length);
  let code = "";
  while (code.length < USER_CODE_LENGTH) {
    for (const b of crypto.getRandomValues(new Uint8Array(16))) {
      if (b < limit && code.length < USER_CODE_LENGTH) code += USER_CODE_ALPHABET[b % USER_CODE_ALPHABET.length];
    }
  }
  return `${code.slice(0, 4)}-${code.slice(4)}`;
}

// Accepts what a person might type ("abcd efgh", "ABCDEFGH") and returns the canonical form, or null.
export function normalizeUserCode(input: string): string | null {
  const letters = input.toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (letters.length !== USER_CODE_LENGTH || [...letters].some((ch) => !USER_CODE_ALPHABET.includes(ch))) return null;
  return `${letters.slice(0, 4)}-${letters.slice(4)}`;
}

// A collected session reads as approved: the person did approve it.
export function publicStatus(session: StoredCliSession, now = Date.now()): CliSessionStatus {
  if (session.status === "consumed") return "approved";
  if (session.status === "denied") return "denied";
  if (session.expiresAt <= now) return "expired";
  return session.status;
}

// A CLI login in internal events: a prefix of its device code's hash, never the device or user code.
const cliSessionResource = (session: Pick<StoredCliSession, "deviceHash">) => ({ type: "cli_session", id: session.deviceHash.slice(0, 12) }) as const;

export const defaultKeyName = (clientName: string) => `CLI (${clientName})`.slice(0, 128);

// APP_URL when the deployment sets it; otherwise the origin the browser used, which the web worker
// forwards (the service binding keeps the public URL; `nuxt dev` sends x-forwarded-host).
export function appOrigin(c: Context<RouteEnv>): string {
  if (c.env.APP_URL) return c.env.APP_URL.replace(/\/+$/, "");
  const url = new URL(c.req.url);
  const forwardedHost = c.req.header("x-forwarded-host");
  return forwardedHost ? `${url.protocol}//${forwardedHost}` : url.origin;
}

async function readSession(c: Context<RouteEnv>, userCode: string): Promise<StoredCliSession | null> {
  const raw = await c.env.KV.get(sessionKey(userCode));
  return raw ? (JSON.parse(raw) as StoredCliSession) : null;
}

const writeSession = (c: Context<RouteEnv>, session: StoredCliSession) => c.env.KV.put(sessionKey(session.userCode), JSON.stringify(session), { expirationTtl: KV_TTL_SECONDS });

// The unauthenticated endpoints reuse the existing limiters under their own keys, so no new binding is
// needed: starting a login shares the sign-in budget, polling the share-link one (a poll every 2 s fits).
async function limited(c: Context<RouteEnv>, limiter: RateLimit | undefined, prefix: string): Promise<boolean> {
  if (!limiter) return false;
  try {
    const { success } = await limiter.limit({ key: `${prefix}:${c.req.header("cf-connecting-ip") ?? "unknown"}` });
    return !success;
  } catch (error) {
    logger.warn("CLI login rate limiter unavailable; allowing request", {}, error);
    return false;
  }
}

const ErrorSchema = z.object({ message: z.string(), data: z.object({ code: z.string() }).optional() });
const json = <T extends z.ZodType>(schema: T, description: string) => ({ description, content: { "application/json": { schema } } });
const body = <T extends z.ZodType>(schema: T) => ({ body: { content: { "application/json": { schema } }, required: false } });
const err = (code: string, message: string) => ({ message, data: { code } });

const StartBody = z.object({ clientName: z.string().trim().min(1).max(100).optional() });
const StartResult = z.object({
  deviceCode: z.string().describe("Secret; send it back to poll. Never show it."),
  userCode: z.string().describe("Shown to the person to compare, e.g. BCDF-GHJK"),
  verificationUrl: z.string(),
  expiresAt: z.number().describe("Unix milliseconds"),
  interval: z.number().describe("Seconds to wait between polls"),
});
const TokenBody = z.object({ deviceCode: z.string().min(1).max(200) });
const TokenResult = z.object({
  apiKey: z.string().describe("The new API key (llk_…), shown once"),
  keyId: z.string(),
  name: z.string(),
  workspaceId: z.string().describe("The workspace the key belongs to"),
  workspaceSlug: z.string(),
  workspaceName: z.string(),
});
const CodeParam = z.object({ userCode: z.string().min(1).max(20) });
const SessionView = z.object({
  userCode: z.string(),
  clientName: z.string(),
  createdAt: z.number(),
  expiresAt: z.number(),
  status: z.enum(["pending", "approved", "denied", "expired"]),
});
const ApproveBody = z.object({ workspaceId: zWorkspaceId, name: z.string().trim().min(1).max(128).optional() });

// The paths the CLI calls without a credential (the device code is theirs): app.ts must not authenticate them.
export const CLI_OPEN_PATHS: ReadonlySet<string> = new Set(["/api/v1/cli/sessions", "/api/v1/cli/sessions/token"]);

export function registerCliSessionRoutes(app: OpenAPIHono<RouteEnv>, { authorize, sessionOnly }: RouteAuth) {
  // Looking at, approving and denying a login needs a person in the UI: an API key must not approve
  // the minting of another key. The two CLI endpoints stay open; the device code is their credential.

  app.openapi(
    createRoute({
      operationId: "cliSessions.start",
      method: "post",
      path: "/api/v1/cli/sessions",
      tags: ["CLI login"],
      summary: "Start a CLI device login",
      description: "No auth. Open `verificationUrl` in a signed-in browser, then poll `/api/v1/cli/sessions/token` every `interval` seconds.",
      request: body(StartBody),
      responses: { 201: json(StartResult, "Session started"), 400: json(ErrorSchema, "Bad request"), 429: json(ErrorSchema, "Too many logins started") },
    }),
    async (c) => {
      if (await limited(c, c.env.LOGIN_RATE_LIMITER, "cli")) return c.json(err("slow_down", "Too many logins started. Wait a minute and try again."), 429);
      const parsed = StartBody.safeParse(await c.req.json().catch(() => ({})));
      if (!parsed.success) return c.json(err("bad_request", "clientName must be 1 to 100 characters."), 400);
      const deviceCode = newDeviceCode();
      const deviceHash = await sha256Hex(deviceCode);
      const now = Date.now();
      const session: StoredCliSession = {
        userCode: newUserCode(),
        deviceHash,
        clientName: parsed.data.clientName ?? "loglane-cli",
        createdAt: now,
        expiresAt: now + CLI_SESSION_TTL_MS,
        status: "pending",
      };
      await writeSession(c, session);
      await c.env.KV.put(deviceKey(deviceHash), session.userCode, { expirationTtl: KV_TTL_SECONDS });
      void emitEvent(c, { origin: "cli", workspaceId: "", type: "cli_session.created", resource: cliSessionResource(session), data: { clientName: session.clientName } });
      return c.json(
        {
          deviceCode,
          userCode: session.userCode,
          verificationUrl: `${appOrigin(c)}/cli/authorize?code=${session.userCode}`,
          expiresAt: session.expiresAt,
          interval: CLI_POLL_INTERVAL_SECONDS,
        },
        201,
      );
    },
  );

  app.openapi(
    createRoute({
      operationId: "cliSessions.token",
      method: "post",
      path: "/api/v1/cli/sessions/token",
      tags: ["CLI login"],
      summary: "Collect the API key of an approved CLI login",
      description:
        "No auth. 428 `authorization_pending` until the person approves; 403 `access_denied` if they deny; 410 `expired_token` once expired or already collected. The key is minted on the first successful call.",
      request: body(TokenBody),
      responses: {
        200: json(TokenResult, "Approved: the new API key"),
        400: json(ErrorSchema, "Bad request"),
        403: json(ErrorSchema, "Denied (`access_denied`)"),
        410: json(ErrorSchema, "Expired or already used (`expired_token`)"),
        428: json(ErrorSchema, "Not approved yet (`authorization_pending`)"),
        429: json(ErrorSchema, "Polling too fast (`slow_down`)"),
      },
    }),
    async (c) => {
      if (await limited(c, c.env.SHARE_RATE_LIMITER, "cli-token")) return c.json(err("slow_down", "Polling too fast."), 429);
      const parsed = TokenBody.safeParse(await c.req.json().catch(() => ({})));
      if (!parsed.success) return c.json(err("bad_request", "deviceCode is required."), 400);
      const expired = () => c.json(err("expired_token", "This login has expired or was already used. Run `loglane login` again."), 410);
      const userCode = await c.env.KV.get(deviceKey(await sha256Hex(parsed.data.deviceCode)));
      const session = userCode ? await readSession(c, userCode) : null;
      if (!session || session.status === "consumed") return expired();
      if (session.status === "denied") return c.json(err("access_denied", "The login was denied in the browser."), 403);
      if (session.expiresAt <= Date.now()) return expired();
      if (session.status === "pending") return c.json(err("authorization_pending", "Waiting for approval in the browser."), 428);
      // Consume first, then mint: a failure in between loses a login, never hands out a second key.
      await writeSession(c, { ...session, status: "consumed" });
      if (!session.workspaceId || !session.userId) return expired();
      // Checked again: the person may have left the workspace or lost the scope since approving.
      const check = await isAuthorisedForWorkspace(c.env, {
        workspaceId: session.workspaceId,
        userId: session.userId,
        apiKey: null,
        scopes: [PermissionScopes.API_KEYS_WRITE],
      });
      if (check.error) return c.json(err("access_denied", "The person who approved can no longer create API keys in this workspace."), 403);
      const name = session.name ?? defaultKeyName(session.clientName);
      const { apiKey, secret } = await createApiKey(c.env, { workspaceId: check.workspace.id, ownerId: session.userId, name, scopes: check.member.scopes });
      const by = { origin: "cli", actor: { type: "user", id: session.userId }, workspaceId: check.workspace.id } as const;
      void emitEvents(c, [
        { ...by, type: "cli_session.token_issued", resource: cliSessionResource(session), data: { clientName: session.clientName, apiKeyId: apiKey.id } },
        { ...by, type: "api_key.created", resource: { type: "api_key", id: apiKey.id }, data: { key: apiKey } },
      ]);
      return c.json({ apiKey: secret, keyId: apiKey.id, name, workspaceId: check.workspace.id, workspaceSlug: check.workspace.slug, workspaceName: check.workspace.name }, 200);
    },
  );

  const findSession = async (c: Context<RouteEnv>, raw: string) => {
    const userCode = normalizeUserCode(raw);
    return userCode ? readSession(c, userCode) : null;
  };
  const notFound = { message: "No login with this code. Run `loglane login` again.", data: { code: "not_found" } };

  app.openapi(
    createRoute({
      operationId: "cliSessions.get",
      method: "get",
      path: "/api/v1/cli/sessions/{userCode}",
      tags: ["CLI login"],
      summary: "Look up a CLI login by its user code",
      description: "UI session only.",
      middleware: [sessionOnly],
      request: { params: CodeParam },
      responses: { 200: json(SessionView, "The login"), 401: { description: "Unauthorized" }, 403: { description: "API keys are refused" }, 404: json(ErrorSchema, "Not found") },
    }),
    async (c) => {
      const session = await findSession(c, c.req.valid("param").userCode);
      if (!session) return c.json(notFound, 404);
      const { userCode, clientName, createdAt, expiresAt } = session;
      return c.json({ userCode, clientName, createdAt, expiresAt, status: publicStatus(session) }, 200);
    },
  );

  const decide = (decision: "approved" | "denied") => async (c: Context<RouteEnv>, raw: string, approval?: { name?: string; workspaceId: string; userId: string }) => {
    const session = await findSession(c, raw);
    if (!session) return { status: 404 as const, body: notFound };
    const status = publicStatus(session);
    if (status === "expired") return { status: 410 as const, body: err("expired_token", "This login has expired. Run `loglane login` again.") };
    if (status !== "pending") return { status: 409 as const, body: err("already_decided", `This login was already ${status}.`) };
    await writeSession(c, {
      ...session,
      status: decision,
      ...(approval ? { name: approval.name ?? defaultKeyName(session.clientName), workspaceId: approval.workspaceId, userId: approval.userId } : {}),
    });
    const resource = cliSessionResource(session);
    if (approval) void emitEvent(c, { type: "cli_session.approved", resource, data: { clientName: session.clientName, workspaceId: approval.workspaceId } });
    else void emitEvent(c, { workspaceId: "", type: "cli_session.denied", resource, data: { clientName: session.clientName } });
    return { status: 200 as const, body: { ok: true as const } };
  };
  const decisionResponses = {
    200: json(z.object({ ok: z.literal(true) }), "Done"),
    400: json(ErrorSchema, "Bad request"),
    401: { description: "Unauthorized" },
    403: { description: "API keys are refused" },
    404: json(ErrorSchema, "Not found"),
    409: json(ErrorSchema, "Already approved or denied (`already_decided`)"),
    410: json(ErrorSchema, "Expired (`expired_token`)"),
  };

  app.openapi(
    createRoute({
      operationId: "cliSessions.approve",
      method: "post",
      path: "/api/v1/cli/sessions/{userCode}/approve",
      tags: ["CLI login"],
      summary: "Approve a CLI login",
      description:
        "UI session only. `workspaceId` is the workspace the key is made in: you must be a member with `api_keys:write`. The CLI's next poll gets a new API key in it, owned by you with your scopes, named `name` (by default `CLI (<client name>)`).",
      middleware: [sessionOnly, authorize([PermissionScopes.API_KEYS_WRITE])],
      request: { params: CodeParam, ...body(ApproveBody) },
      responses: decisionResponses,
    }),
    async (c) => {
      const parsed = ApproveBody.safeParse(await c.req.json().catch(() => ({})));
      if (!parsed.success) return c.json(err("bad_request", "Approving needs a workspaceId, and an API key name of 1 to 128 characters."), 400);
      const result = await decide("approved")(c, c.req.valid("param").userCode, { name: parsed.data.name, workspaceId: c.get("workspace").id, userId: c.get("user").id });
      return c.json(result.body, result.status);
    },
  );

  app.openapi(
    createRoute({
      operationId: "cliSessions.deny",
      method: "post",
      path: "/api/v1/cli/sessions/{userCode}/deny",
      tags: ["CLI login"],
      summary: "Deny a CLI login",
      description: "UI session only.",
      middleware: [sessionOnly],
      request: { params: CodeParam },
      responses: decisionResponses,
    }),
    async (c) => {
      const result = await decide("denied")(c, c.req.valid("param").userCode);
      return c.json(result.body, result.status);
    },
  );
}
