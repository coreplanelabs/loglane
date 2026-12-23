import { Exception, newId } from "@loglane/core";
import { and, desc, eq, isNull, lt, or } from "drizzle-orm";
import { open, randomToken, type SecretBoxEnv, seal, sha256Hex } from "@loglane/store/crypto";
import { registerPublicLink, unregisterPublicLink } from "@loglane/store/public-links";
import { getDrizzleClient, type StoreEnv } from "../store";
import type { EventsSnapshotDocument, Snapshot, SnapshotDocument, SnapshotKind, SnapshotRow, SnapshotVisibility } from "../models/snapshots";
import { querySnapshots } from "../schemas/snapshots";
import { LAST_VIEWED_EVERY_MS } from "./shares";
import { notFound } from "./versioned";

export type { Snapshot, SnapshotDocument, SnapshotKind, SnapshotVisibility } from "../models/snapshots";

// A trace's or a request's events, rather than a query's results (which may predate `kind`).
export const isEventsSnapshot = (document: SnapshotDocument): document is EventsSnapshotDocument => document.kind === "trace" || document.kind === "request";

export type SnapshotEnv = StoreEnv & SecretBoxEnv;

export const SNAPSHOT_TOKEN_PREFIX = "llq_";
export const SNAPSHOT_PATH_PREFIX = "/snapshot/";

// A snapshot token is the prefix and 32 base64url characters (24 random bytes). Anything else is refused
// before it costs a lookup.
export function looksLikeSnapshotToken(token: string): boolean {
  return token.length === SNAPSHOT_TOKEN_PREFIX.length + 32 && token.startsWith(SNAPSHOT_TOKEN_PREFIX) && /^[A-Za-z0-9_-]+$/.test(token.slice(SNAPSHOT_TOKEN_PREFIX.length));
}

const isLive = (row: Pick<SnapshotRow, "revokedAt" | "expiresAt">, now: number) => row.revokedAt === null && (row.expiresAt === null || row.expiresAt > now);

// The R2 key of a snapshot's results. Not derived from the token, so the bucket's listing reveals no link.
// Per workspace, so two workspaces can never share an object.
export const snapshotObjectKey = (workspaceId: string, id: string) => `snapshots/${workspaceId}/${id}.json`;

async function toSnapshot(env: SnapshotEnv, row: SnapshotRow): Promise<Snapshot> {
  const token = await open(env, { ciphertext: row.tokenCiphertext, iv: row.tokenIv });
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    kind: row.kind,
    visibility: row.visibility,
    path: `${SNAPSHOT_PATH_PREFIX}${token}`,
    tokenHint: row.tokenHint,
    sizeBytes: row.sizeBytes,
    range: { from: row.rangeFrom, to: row.rangeTo },
    hasOutliers: row.hasOutliers,
    createdAt: row.createdAt,
    createdBy: row.createdBy,
    lastEditedBy: row.lastEditedBy,
    expiresAt: row.expiresAt,
    lastViewedAt: row.lastViewedAt,
  };
}

// A new id and token, before the results are written: the caller stores the object under `objectKey`,
// then records the row with `recordSnapshot`, so a row never points at a missing object.
export function newSnapshotId(): string {
  return newId("query_snapshot");
}

export async function recordSnapshot(
  env: SnapshotEnv,
  params: {
    id: string;
    title: string;
    description?: string | null;
    kind?: SnapshotKind;
    visibility: SnapshotVisibility;
    sizeBytes: number;
    range: { from: number; to: number };
    hasOutliers: boolean;
    expiresAt?: number | null;
    createdBy?: string | null;
  },
): Promise<Snapshot> {
  const now = Date.now();
  const expiresAt = params.expiresAt ?? null;
  if (expiresAt !== null && expiresAt <= now) throw new Exception("The expiry must be in the future.", 400);
  const token = randomToken(SNAPSHOT_TOKEN_PREFIX);
  const sealed = await seal(env, token);
  await registerPublicLink(env, { token, kind: "snapshot", workspaceId: env.workspaceId, resourceId: params.id });
  const row: SnapshotRow = {
    id: params.id,
    title: params.title,
    description: params.description || null,
    kind: params.kind ?? "results",
    visibility: params.visibility,
    objectKey: snapshotObjectKey(env.workspaceId, params.id),
    sizeBytes: params.sizeBytes,
    rangeFrom: params.range.from,
    rangeTo: params.range.to,
    hasOutliers: params.hasOutliers,
    tokenCiphertext: sealed.ciphertext,
    tokenIv: sealed.iv,
    tokenHash: await sha256Hex(token),
    tokenHint: token.slice(-4),
    createdAt: now,
    createdBy: params.createdBy ?? null,
    lastEditedBy: params.createdBy ?? null,
    expiresAt,
    revokedAt: null,
    lastViewedAt: null,
  };
  await getDrizzleClient(env).insert(querySnapshots).values(row);
  return toSnapshot(env, row);
}

// Every snapshot that still opens, newest first.
export async function listSnapshots(env: SnapshotEnv): Promise<Snapshot[]> {
  const now = Date.now();
  const rows = await getDrizzleClient(env).select().from(querySnapshots).where(isNull(querySnapshots.revokedAt)).orderBy(desc(querySnapshots.createdAt));
  return Promise.all(rows.filter((row) => isLive(row, now)).map((row) => toSnapshot(env, row)));
}

async function liveRow(env: StoreEnv, id: string): Promise<SnapshotRow> {
  const [row] = await getDrizzleClient(env)
    .select()
    .from(querySnapshots)
    .where(and(eq(querySnapshots.id, id), isNull(querySnapshots.revokedAt)))
    .limit(1);
  if (!row) throw notFound("snapshot", id);
  return row;
}

export async function updateSnapshot(
  env: SnapshotEnv,
  id: string,
  changes: { title?: string; description?: string | null; visibility?: SnapshotVisibility; expiresAt?: number | null; editedBy?: string | null },
): Promise<Snapshot> {
  if (changes.expiresAt !== undefined && changes.expiresAt !== null && changes.expiresAt <= Date.now()) throw new Exception("The expiry must be in the future.", 400);
  await liveRow(env, id);
  const set: Partial<SnapshotRow> = {};
  if (changes.title !== undefined) set.title = changes.title;
  if (changes.description !== undefined) set.description = changes.description || null;
  if (changes.visibility !== undefined) set.visibility = changes.visibility;
  if (changes.expiresAt !== undefined) set.expiresAt = changes.expiresAt;
  // Nothing to change is not an edit, so the last editor stays as it was.
  if (Object.keys(set).length === 0) return toSnapshot(env, await liveRow(env, id));
  if (changes.editedBy !== undefined) set.lastEditedBy = changes.editedBy;
  const [row] = await getDrizzleClient(env).update(querySnapshots).set(set).where(eq(querySnapshots.id, id)).returning();
  return toSnapshot(env, row as SnapshotRow);
}

// Turns the link off and returns the R2 key, for the caller to delete the results.
export async function revokeSnapshot(env: StoreEnv, id: string, revokedBy?: string | null): Promise<{ objectKey: string }> {
  const rows = await getDrizzleClient(env)
    .update(querySnapshots)
    .set({ revokedAt: Date.now(), ...(revokedBy === undefined ? {} : { lastEditedBy: revokedBy }) })
    .where(and(eq(querySnapshots.id, id), isNull(querySnapshots.revokedAt)))
    .returning({ objectKey: querySnapshots.objectKey, tokenHash: querySnapshots.tokenHash });
  if (!rows[0]) throw notFound("snapshot", id);
  await unregisterPublicLink(env, rows[0].tokenHash);
  return { objectKey: rows[0].objectKey };
}

// The row a token opens, or null: unknown, revoked and expired all look the same to the caller.
export async function resolveSnapshot(env: StoreEnv, token: string, now = Date.now()): Promise<SnapshotRow | null> {
  if (!looksLikeSnapshotToken(token)) return null;
  const [row] = await getDrizzleClient(env)
    .select()
    .from(querySnapshots)
    .where(eq(querySnapshots.tokenHash, await sha256Hex(token)))
    .limit(1);
  return row && isLive(row, now) ? row : null;
}

// Records a view, at most once per LAST_VIEWED_EVERY_MS.
export async function touchSnapshot(env: StoreEnv, row: Pick<SnapshotRow, "id" | "lastViewedAt">, now = Date.now()): Promise<boolean> {
  if (row.lastViewedAt !== null && now - row.lastViewedAt < LAST_VIEWED_EVERY_MS) return false;
  const rows = await getDrizzleClient(env)
    .update(querySnapshots)
    .set({ lastViewedAt: now })
    .where(and(eq(querySnapshots.id, row.id), or(isNull(querySnapshots.lastViewedAt), lt(querySnapshots.lastViewedAt, now - LAST_VIEWED_EVERY_MS))))
    .returning({ id: querySnapshots.id });
  return rows.length > 0;
}
