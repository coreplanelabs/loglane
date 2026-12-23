import { newId, randomToken } from "@loglane/core";
import { and, desc, eq, isNull } from "drizzle-orm";
import { getDrizzleClient, type StoreEnv } from "../d1";
import type { PermissionString } from "../schemas/permissions";
import { apiKeys } from "../schemas/workspaces";

export type ApiKeyRow = typeof apiKeys.$inferSelect;
// What leaves the store: never the hash, and deleted keys are not returned at all.
export type ApiKey = Omit<ApiKeyRow, "hash" | "deletedAt">;

export const API_KEY_PREFIX = "llk_";
const SECRET_HEX_LENGTH = 48;

const strip = ({ hash: _hash, deletedAt: _deletedAt, ...rest }: ApiKeyRow): ApiKey => rest;

export async function hashSecret(secret: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(secret));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

// A secret is its prefix and 48 hex characters; anything else is refused before a lookup.
export function looksLikeSecret(secret: string, prefix: string): boolean {
  return secret.length === prefix.length + SECRET_HEX_LENGTH && secret.startsWith(prefix) && /^[0-9a-f]+$/.test(secret.slice(prefix.length));
}

export function newSecret(prefix: string): { secret: string; hint: string } {
  const secret = `${prefix}${randomToken(SECRET_HEX_LENGTH / 2)}`;
  return { secret, hint: `${secret.slice(0, 8)}…${secret.slice(-4)}` };
}

export async function createApiKey(
  env: StoreEnv,
  params: { workspaceId: string; ownerId: string; name: string; scopes: PermissionString[] },
): Promise<{ apiKey: ApiKey; secret: string }> {
  const { secret, hint } = newSecret(API_KEY_PREFIX);
  const now = Date.now();
  const row: ApiKeyRow = {
    id: newId("api_key"),
    hash: await hashSecret(secret),
    hint,
    workspaceId: params.workspaceId,
    name: params.name,
    ownerId: params.ownerId,
    scopes: params.scopes,
    createdBy: params.ownerId,
    lastEditedBy: params.ownerId,
    lastActiveAt: null,
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
  };
  await getDrizzleClient(env).insert(apiKeys).values(row);
  return { apiKey: strip(row), secret };
}

export async function listApiKeys(env: StoreEnv, params: { workspaceId: string; ownerId?: string }): Promise<ApiKey[]> {
  const rows = await getDrizzleClient(env)
    .select()
    .from(apiKeys)
    .where(and(eq(apiKeys.workspaceId, params.workspaceId), isNull(apiKeys.deletedAt), params.ownerId ? eq(apiKeys.ownerId, params.ownerId) : undefined))
    .orderBy(desc(apiKeys.createdAt));
  return rows.map(strip);
}

export async function getApiKey(env: StoreEnv, params: { workspaceId: string; id: string }): Promise<ApiKey | null> {
  const row = await getDrizzleClient(env)
    .select()
    .from(apiKeys)
    .where(and(eq(apiKeys.workspaceId, params.workspaceId), eq(apiKeys.id, params.id), isNull(apiKeys.deletedAt)))
    .get();
  return row ? strip(row) : null;
}

export async function renameApiKey(env: StoreEnv, params: { workspaceId: string; id: string; name: string; editedBy: string }): Promise<ApiKey | null> {
  const [row] = await getDrizzleClient(env)
    .update(apiKeys)
    .set({ name: params.name, lastEditedBy: params.editedBy, updatedAt: Date.now() })
    .where(and(eq(apiKeys.workspaceId, params.workspaceId), eq(apiKeys.id, params.id), isNull(apiKeys.deletedAt)))
    .returning();
  return row ? strip(row) : null;
}

export async function deleteApiKey(env: StoreEnv, params: { workspaceId: string; id: string; deletedBy: string }): Promise<boolean> {
  const rows = await getDrizzleClient(env)
    .update(apiKeys)
    .set({ deletedAt: Date.now(), lastEditedBy: params.deletedBy })
    .where(and(eq(apiKeys.workspaceId, params.workspaceId), eq(apiKeys.id, params.id), isNull(apiKeys.deletedAt)))
    .returning({ id: apiKeys.id });
  if (rows.length) verified.clear();
  return rows.length > 0;
}

// Verified secrets stay in the isolate for a minute, so a deleted key stops working everywhere within a
// minute and a busy caller costs one D1 read per isolate per minute.
const CACHE_TTL_MS = 60_000;
const LAST_ACTIVE_EVERY_MS = 10 * 60_000;
const verified = new Map<string, { apiKey: ApiKey | null; expiresAt: number }>();
const lastActiveWrites = new Map<string, number>();

export async function verifyApiKey(env: StoreEnv, secret: string, ctx?: Pick<ExecutionContext, "waitUntil">): Promise<ApiKey | null> {
  if (!looksLikeSecret(secret, API_KEY_PREFIX)) return null;
  const hash = await hashSecret(secret);
  const now = Date.now();
  const cached = verified.get(hash);
  let apiKey: ApiKey | null;
  if (cached && cached.expiresAt > now) apiKey = cached.apiKey;
  else {
    const row = await getDrizzleClient(env)
      .select()
      .from(apiKeys)
      .where(and(eq(apiKeys.hash, hash), isNull(apiKeys.deletedAt)))
      .get();
    apiKey = row ? strip(row) : null;
    verified.set(hash, { apiKey, expiresAt: now + CACHE_TTL_MS });
  }
  if (apiKey && ctx && now - (lastActiveWrites.get(apiKey.id) ?? 0) > LAST_ACTIVE_EVERY_MS) {
    lastActiveWrites.set(apiKey.id, now);
    const id = apiKey.id;
    ctx.waitUntil(Promise.resolve(getDrizzleClient(env).update(apiKeys).set({ lastActiveAt: now }).where(eq(apiKeys.id, id))).catch(() => {}));
  }
  return apiKey;
}

export function clearApiKeyCache() {
  verified.clear();
  lastActiveWrites.clear();
}
