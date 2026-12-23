import { newId } from "@loglane/core";
import { and, count, desc, eq, getTableColumns, isNull } from "drizzle-orm";
import { getDrizzleClient, type StoreEnv } from "../d1";
import { telemetryTokens, workspaces } from "../schemas/workspaces";
import { hashSecret, looksLikeSecret, newSecret } from "./api-keys";

type Row = typeof telemetryTokens.$inferSelect;
// What leaves the store: never the hash, and revoked tokens are not returned at all.
export type TelemetryToken = Omit<Row, "hash" | "revokedAt">;

export const TELEMETRY_TOKEN_PREFIX = "lli_";

const strip = ({ hash: _hash, revokedAt: _revokedAt, ...rest }: Row): TelemetryToken => rest;

export async function createTelemetryToken(env: StoreEnv, params: { workspaceId: string; name: string; createdBy: string }): Promise<{ token: TelemetryToken; secret: string }> {
  const { secret, hint } = newSecret(TELEMETRY_TOKEN_PREFIX);
  const now = Date.now();
  const row: Row = {
    id: newId("telemetry_token"),
    hash: await hashSecret(secret),
    hint,
    workspaceId: params.workspaceId,
    name: params.name,
    createdBy: params.createdBy,
    lastEditedBy: params.createdBy,
    lastUsedAt: null,
    createdAt: now,
    updatedAt: now,
    revokedAt: null,
  };
  await getDrizzleClient(env).insert(telemetryTokens).values(row);
  return { token: strip(row), secret };
}

export async function listTelemetryTokens(env: StoreEnv, workspaceId: string): Promise<TelemetryToken[]> {
  const rows = await getDrizzleClient(env)
    .select()
    .from(telemetryTokens)
    .where(and(eq(telemetryTokens.workspaceId, workspaceId), isNull(telemetryTokens.revokedAt)))
    .orderBy(desc(telemetryTokens.createdAt));
  return rows.map(strip);
}

export async function countTelemetryTokens(env: StoreEnv, workspaceId: string): Promise<number> {
  const [row] = await getDrizzleClient(env)
    .select({ n: count() })
    .from(telemetryTokens)
    .where(and(eq(telemetryTokens.workspaceId, workspaceId), isNull(telemetryTokens.revokedAt)));
  return row?.n ?? 0;
}

export async function renameTelemetryToken(env: StoreEnv, params: { workspaceId: string; id: string; name: string; editedBy: string }): Promise<boolean> {
  const rows = await getDrizzleClient(env)
    .update(telemetryTokens)
    .set({ name: params.name, lastEditedBy: params.editedBy, updatedAt: Date.now() })
    .where(and(eq(telemetryTokens.workspaceId, params.workspaceId), eq(telemetryTokens.id, params.id), isNull(telemetryTokens.revokedAt)))
    .returning({ id: telemetryTokens.id });
  return rows.length > 0;
}

export async function revokeTelemetryToken(env: StoreEnv, params: { workspaceId: string; id: string; revokedBy: string }): Promise<boolean> {
  const rows = await getDrizzleClient(env)
    .update(telemetryTokens)
    .set({ revokedAt: Date.now(), lastEditedBy: params.revokedBy })
    .where(and(eq(telemetryTokens.workspaceId, params.workspaceId), eq(telemetryTokens.id, params.id), isNull(telemetryTokens.revokedAt)))
    .returning({ id: telemetryTokens.id });
  if (rows.length) verified.clear();
  return rows.length > 0;
}

// Verified secrets stay in the isolate for a minute, so a revoked token stops working everywhere within
// a minute (so do all of a deleted workspace's) and the hot ingest path costs one D1 read per isolate per minute.
const CACHE_TTL_MS = 60_000;
const LAST_USED_EVERY_MS = 10 * 60_000;
const verified = new Map<string, { token: TelemetryToken | null; expiresAt: number }>();
const lastUsedWrites = new Map<string, number>();

export async function verifyTelemetryToken(env: StoreEnv, secret: string, ctx?: Pick<ExecutionContext, "waitUntil">): Promise<TelemetryToken | null> {
  if (!looksLikeSecret(secret, TELEMETRY_TOKEN_PREFIX)) return null;
  const hash = await hashSecret(secret);
  const now = Date.now();
  const cached = verified.get(hash);
  let token: TelemetryToken | null;
  if (cached && cached.expiresAt > now) token = cached.token;
  else {
    const row = await getDrizzleClient(env)
      .select(getTableColumns(telemetryTokens))
      .from(telemetryTokens)
      .innerJoin(workspaces, eq(workspaces.id, telemetryTokens.workspaceId))
      .where(and(eq(telemetryTokens.hash, hash), isNull(telemetryTokens.revokedAt), isNull(workspaces.deletedAt)))
      .get();
    token = row ? strip(row) : null;
    verified.set(hash, { token, expiresAt: now + CACHE_TTL_MS });
  }
  if (token && ctx && now - (lastUsedWrites.get(token.id) ?? 0) > LAST_USED_EVERY_MS) {
    lastUsedWrites.set(token.id, now);
    const id = token.id;
    ctx.waitUntil(Promise.resolve(getDrizzleClient(env).update(telemetryTokens).set({ lastUsedAt: now }).where(eq(telemetryTokens.id, id))).catch(() => {}));
  }
  return token;
}

export function clearTelemetryTokenCache() {
  verified.clear();
  lastUsedWrites.clear();
}
