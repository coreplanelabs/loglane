import { Exception, newId } from "@loglane/core";
import { and, desc, eq, isNull, lt, or } from "drizzle-orm";
import { open, randomToken, type SecretBoxEnv, seal, sha256Hex } from "@loglane/store/crypto";
import { registerPublicLink, unregisterPublicLink } from "@loglane/store/public-links";
import { getDrizzleClient, type StoreEnv } from "../store";
import type { Dashboard, Widget } from "../models";
import type { Share, ShareRow } from "../models/shares";
import { dashboardShares } from "../schemas/shares";
import { getDashboard } from "./dashboards";
import { notFound } from "./versioned";

export type { Share } from "../models/shares";

export type ShareEnv = StoreEnv & SecretBoxEnv;

export const SHARE_TOKEN_PREFIX = "lls_";
export const SHARE_PATH_PREFIX = "/share/";
// lastViewedAt is a hint for the owner, not an audit log: one write per link per five minutes at most.
export const LAST_VIEWED_EVERY_MS = 5 * 60_000;

// A share token is the prefix and 32 base64url characters (24 random bytes). Anything else is refused
// before it costs a lookup.
export function looksLikeShareToken(token: string): boolean {
  return token.length === SHARE_TOKEN_PREFIX.length + 32 && token.startsWith(SHARE_TOKEN_PREFIX) && /^[A-Za-z0-9_-]+$/.test(token.slice(SHARE_TOKEN_PREFIX.length));
}

export const isLive = (row: Pick<ShareRow, "revokedAt" | "expiresAt">, now: number) => row.revokedAt === null && (row.expiresAt === null || row.expiresAt > now);

async function toShare(env: ShareEnv, row: ShareRow): Promise<Share> {
  const token = await open(env, { ciphertext: row.tokenCiphertext, iv: row.tokenIv });
  return {
    id: row.id,
    dashboardId: row.dashboardId,
    widgetId: row.widgetId,
    path: `${SHARE_PATH_PREFIX}${token}`,
    tokenHint: row.tokenHint,
    createdAt: row.createdAt,
    createdBy: row.createdBy,
    lastEditedBy: row.lastEditedBy,
    expiresAt: row.expiresAt,
    lastViewedAt: row.lastViewedAt,
  };
}

async function newRow(env: ShareEnv, params: { dashboardId: string; widgetId: string | null; expiresAt: number | null; createdBy: string | null }): Promise<ShareRow> {
  const token = randomToken(SHARE_TOKEN_PREFIX);
  const sealed = await seal(env, token);
  await registerPublicLink(env, { token, kind: "share", workspaceId: env.workspaceId, resourceId: params.dashboardId });
  return {
    id: newId("dashboard_share"),
    dashboardId: params.dashboardId,
    widgetId: params.widgetId,
    tokenCiphertext: sealed.ciphertext,
    tokenIv: sealed.iv,
    tokenHash: await sha256Hex(token),
    tokenHint: token.slice(-4),
    createdAt: Date.now(),
    createdBy: params.createdBy,
    lastEditedBy: params.createdBy,
    revokedAt: null,
    expiresAt: params.expiresAt,
    lastViewedAt: null,
  };
}

const sameTarget = (dashboardId: string, widgetId: string | null) =>
  and(eq(dashboardShares.dashboardId, dashboardId), widgetId === null ? isNull(dashboardShares.widgetId) : eq(dashboardShares.widgetId, widgetId));

async function unrevoked(env: ShareEnv, dashboardId: string, widgetId: string | null): Promise<ShareRow | null> {
  const [row] = await getDrizzleClient(env)
    .select()
    .from(dashboardShares)
    .where(and(sameTarget(dashboardId, widgetId), isNull(dashboardShares.revokedAt)))
    .limit(1);
  return row ?? null;
}

async function requireDashboard(env: ShareEnv, dashboardId: string, widgetId: string | null): Promise<Dashboard> {
  const dashboard = await getDashboard(env, dashboardId);
  if (!dashboard) throw notFound("dashboard", dashboardId);
  const widget = widgetId === null ? null : dashboard.widgets.find((candidate) => candidate.id === widgetId);
  if (widgetId !== null && !widget) throw notFound("widget", widgetId);
  // A list shows individual events, and a public link shows only aggregates.
  if (widget?.type === "list") throw new Exception("A list widget shows individual events, so it cannot be embedded publicly.", 400);
  return dashboard;
}

// The live links of a dashboard (its own and its widgets'), newest first. Expired ones are left out: they
// no longer open, and creating a link again replaces them.
export async function listShares(env: ShareEnv, dashboardId: string): Promise<Share[]> {
  const now = Date.now();
  const rows = await getDrizzleClient(env)
    .select()
    .from(dashboardShares)
    .where(and(eq(dashboardShares.dashboardId, dashboardId), isNull(dashboardShares.revokedAt)))
    .orderBy(desc(dashboardShares.createdAt));
  return Promise.all(rows.filter((row) => isLive(row, now)).map((row) => toShare(env, row)));
}

// Creating is idempotent: the live link is returned as it is. An expired one is revoked and replaced in
// the same transaction, so the one-live-link index never sees two.
export async function createShare(
  env: ShareEnv,
  params: { dashboardId: string; widgetId?: string | null; expiresAt?: number | null; createdBy?: string | null },
): Promise<{ share: Share; created: boolean }> {
  const widgetId = params.widgetId ?? null;
  const expiresAt = params.expiresAt ?? null;
  await requireDashboard(env, params.dashboardId, widgetId);
  const now = Date.now();
  if (expiresAt !== null && expiresAt <= now) throw new Exception("The expiry must be in the future.", 400);

  const existing = await unrevoked(env, params.dashboardId, widgetId);
  if (existing && isLive(existing, now)) return { share: await toShare(env, existing), created: false };

  const row = await newRow(env, { dashboardId: params.dashboardId, widgetId, expiresAt, createdBy: params.createdBy ?? null });
  const db = getDrizzleClient(env);
  try {
    if (existing) {
      db.transaction((tx) => {
        tx.update(dashboardShares).set({ revokedAt: now }).where(eq(dashboardShares.id, existing.id)).run();
        tx.insert(dashboardShares).values(row).run();
      });
    } else {
      await db.insert(dashboardShares).values(row);
    }
  } catch (error) {
    // Two owners clicked at once and the other insert won: theirs is the live link.
    const winner = await unrevoked(env, params.dashboardId, widgetId);
    if (winner && isLive(winner, now)) return { share: await toShare(env, winner), created: false };
    throw error;
  }
  return { share: await toShare(env, row), created: true };
}

async function liveRow(env: ShareEnv, dashboardId: string, shareId: string): Promise<ShareRow> {
  const [row] = await getDrizzleClient(env)
    .select()
    .from(dashboardShares)
    .where(and(eq(dashboardShares.id, shareId), eq(dashboardShares.dashboardId, dashboardId), isNull(dashboardShares.revokedAt)))
    .limit(1);
  if (!row) throw notFound("share", shareId);
  return row;
}

// A new token for the same dashboard or widget, keeping the expiry; the old link stops working at once.
// The revoke runs before the insert in one transaction, so the live-link index holds. The new row is the
// rotator's (its creator and last editor); without one it keeps the old row's creator.
export async function rotateShare(env: ShareEnv, dashboardId: string, shareId: string, rotatedBy?: string | null): Promise<Share> {
  const old = await liveRow(env, dashboardId, shareId);
  const now = Date.now();
  const row = await newRow(env, {
    dashboardId,
    widgetId: old.widgetId,
    expiresAt: old.expiresAt !== null && old.expiresAt > now ? old.expiresAt : null,
    createdBy: rotatedBy !== undefined ? rotatedBy : old.createdBy,
  });
  const db = getDrizzleClient(env);
  db.transaction((tx) => {
    tx.update(dashboardShares)
      .set({ revokedAt: now })
      .where(and(eq(dashboardShares.id, old.id), isNull(dashboardShares.revokedAt)))
      .run();
    tx.insert(dashboardShares).values(row).run();
  });
  await unregisterPublicLink(env, old.tokenHash);
  return toShare(env, row);
}

export async function setShareExpiry(env: ShareEnv, dashboardId: string, shareId: string, expiresAt: number | null, editedBy?: string | null): Promise<Share> {
  if (expiresAt !== null && expiresAt <= Date.now()) throw new Exception("The expiry must be in the future.", 400);
  await liveRow(env, dashboardId, shareId);
  const [row] = await getDrizzleClient(env)
    .update(dashboardShares)
    .set({ expiresAt, ...(editedBy !== undefined && { lastEditedBy: editedBy }) })
    .where(eq(dashboardShares.id, shareId))
    .returning();
  return toShare(env, row as ShareRow);
}

export async function revokeShare(env: ShareEnv, dashboardId: string, shareId: string, revokedBy?: string | null): Promise<void> {
  const rows = await getDrizzleClient(env)
    .update(dashboardShares)
    .set({ revokedAt: Date.now(), ...(revokedBy === undefined ? {} : { lastEditedBy: revokedBy }) })
    .where(and(eq(dashboardShares.id, shareId), eq(dashboardShares.dashboardId, dashboardId), isNull(dashboardShares.revokedAt)))
    .returning({ id: dashboardShares.id, tokenHash: dashboardShares.tokenHash });
  if (rows.length === 0) throw notFound("share", shareId);
  await unregisterPublicLink(env, rows[0]?.tokenHash ?? "");
}

export interface ResolvedShare {
  share: ShareRow;
  dashboard: Dashboard;
  // The widgets the link may show: all of the dashboard's, or the one it embeds.
  widgets: Widget[];
}

// What a public token opens, or null: unknown, revoked, expired, or pointing at a dashboard or widget
// that no longer exists all look the same to the caller.
export async function resolveShare(env: StoreEnv, token: string, now = Date.now()): Promise<ResolvedShare | null> {
  if (!looksLikeShareToken(token)) return null;
  const [share] = await getDrizzleClient(env)
    .select()
    .from(dashboardShares)
    .where(eq(dashboardShares.tokenHash, await sha256Hex(token)))
    .limit(1);
  if (!share || !isLive(share, now)) return null;
  const dashboard = await getDashboard(env, share.dashboardId);
  if (!dashboard) return null;
  const widgets = share.widgetId === null ? dashboard.widgets : dashboard.widgets.filter((widget) => widget.id === share.widgetId);
  if (share.widgetId !== null && widgets.length === 0) return null;
  return { share, dashboard, widgets };
}

// Records a view, at most once per LAST_VIEWED_EVERY_MS. The caller skips the write when the row it read
// is recent; the condition covers concurrent viewers.
export async function touchShare(env: StoreEnv, share: Pick<ShareRow, "id" | "lastViewedAt">, now = Date.now()): Promise<boolean> {
  if (share.lastViewedAt !== null && now - share.lastViewedAt < LAST_VIEWED_EVERY_MS) return false;
  const rows = await getDrizzleClient(env)
    .update(dashboardShares)
    .set({ lastViewedAt: now })
    .where(and(eq(dashboardShares.id, share.id), or(isNull(dashboardShares.lastViewedAt), lt(dashboardShares.lastViewedAt, now - LAST_VIEWED_EVERY_MS))))
    .returning({ id: dashboardShares.id });
  return rows.length > 0;
}
