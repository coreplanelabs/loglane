import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import type { Context } from "hono";
import { Exception } from "@loglane/core";
import * as logger from "@loglane/core/logger";
import type { ResolvedShare } from "@loglane/durable-workspaces/operations/shares";
import { getWorkspaceStub } from "@loglane/durable-workspaces/stub";
import { zCreateShare, zEditShare, zShare } from "@loglane/durable-workspaces/zod/shares";
import { PermissionScopes } from "@loglane/store/permissions";
import { findPublicLink } from "@loglane/store/public-links";
import { buildQueryRequest, DEFAULT_RANGE, type TimeRange } from "@loglane/telemetry/explorer";
import { engineDeps } from "../engine/deps";
import { runQuery } from "../engine/run-query";
import { actorId, workspaceStub } from "../workspace";
import { emitEvent } from "../events";
import type { Share } from "@loglane/durable-workspaces/models/shares";
import type { ShareRecord } from "@loglane/internal-events";
import { body, errors, json, ok, workspaceAnd } from "./openapi";
import type { RouteAuth, RouteEnv } from "./types";

// Public links to dashboards and embeddable charts.
//
// Owner routes live under /api/v1/dashboards/{workspaceId}/{id}/shares and need the dashboards scopes
// (UI sessions and API keys).
//
// Public routes live under /api/public/shares and take no auth: the token is the credential. The DO index
// says which workspace holds the token, and that workspace's object resolves it. They return names and
// layout, and query results that the server computes from the stored widget, never a query definition.
// Unknown, revoked, expired and dead links are the same 404.

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
export const SHARE_MAX_RANGE_MS = 30 * DAY;
// Viewers' clocks drift; a few minutes of slack keeps "now" from being refused.
export const SHARE_FUTURE_SKEW_MS = 5 * MINUTE;
// Responses are cached this long, keyed by a window rounded to the same step, so viewers in the same
// half-minute share one lake query.
export const SHARE_CACHE_SECONDS = 30;
const STEP_MS = SHARE_CACHE_SECONDS * 1000;

const dashboardParam = workspaceAnd({ id: z.string().min(1).max(128) });
const shareParam = workspaceAnd({ id: z.string().min(1).max(128), shareId: z.string().min(1).max(128) });

// ---------- the viewer's window ----------

const UNITS: Record<string, number> = { m: MINUTE, h: 60 * MINUTE, d: DAY };

// `last` is a duration: `15m`, `1h`, `24h`, `7d`, or milliseconds. Null when it is not one.
export function parseDuration(value: string): number | null {
  const match = /^(\d{1,7})([mhd])?$/.exec(value.trim());
  if (!match) return null;
  const ms = Number(match[1]) * (match[2] ? (UNITS[match[2]] as number) : 1);
  return ms > 0 ? ms : null;
}

export type ShareWindow = { from: number; to: number };

// The window a public request reads: `last`, or `from` and `to` (epoch ms), or the dashboard's default.
// An explicit window is checked, not clamped, so the chart never shows something other than what the
// viewer asked for; the stored default is clamped, since the viewer did not choose it. Ends are rounded
// down to the cache step so the query and the cache key agree.
export function resolveShareWindow(params: { last?: string; from?: string; to?: string }, fallback: TimeRange | null, now: number): ShareWindow {
  const roundedNow = Math.floor(now / STEP_MS) * STEP_MS;
  const round = (ms: number) => Math.floor(ms / STEP_MS) * STEP_MS;
  if (params.last !== undefined) {
    const ms = parseDuration(params.last);
    if (ms === null) throw new Exception("`last` must be a duration such as 1h, 24h or 7d.", 400);
    if (ms > SHARE_MAX_RANGE_MS) throw new Exception("A shared chart shows at most 30 days.", 400);
    return { from: roundedNow - ms, to: roundedNow };
  }
  if (params.from !== undefined || params.to !== undefined) {
    const from = Number(params.from);
    const to = Number(params.to);
    if (!/^\d{1,15}$/.test(params.from ?? "") || !/^\d{1,15}$/.test(params.to ?? "")) throw new Exception("`from` and `to` must both be epoch milliseconds.", 400);
    if (from >= to) throw new Exception("The range must start before it ends.", 400);
    if (to > now + SHARE_FUTURE_SKEW_MS) throw new Exception("The range must not end in the future.", 400);
    if (to - from > SHARE_MAX_RANGE_MS) throw new Exception("A shared chart shows at most 30 days.", 400);
    return { from: round(from), to: Math.max(round(to), round(from) + STEP_MS) };
  }
  const range = fallback ?? DEFAULT_RANGE;
  if (range.kind === "relative") return { from: roundedNow - Math.min(range.ms, SHARE_MAX_RANGE_MS), to: roundedNow };
  const to = Math.min(round(range.to), roundedNow);
  return { from: Math.max(round(range.from), to - SHARE_MAX_RANGE_MS), to };
}

// ---------- public helpers ----------

type Ctx = Context<RouteEnv>;

const notFound = (c: Ctx) => c.json({ message: "This link does not exist or has been turned off." }, 404, publicHeaders);
const publicHeaders = { "Referrer-Policy": "no-referrer", "X-Robots-Tag": "noindex", "Cache-Control": "no-store" };

// Per viewer and per link. Fails open: without the binding, or when it errors, the request goes on.
async function limited(c: Ctx, tokenHash: string): Promise<boolean> {
  const limiter = c.env.SHARE_RATE_LIMITER;
  if (!limiter) return false;
  const ip = c.req.header("cf-connecting-ip") ?? "unknown";
  try {
    const { success } = await limiter.limit({ key: `${ip}:${tokenHash.slice(0, 16)}` });
    return !success;
  } catch (error) {
    logger.warn("Share rate limiter unavailable; allowing request", {}, error);
    return false;
  }
}

// caches.default exists on Workers; elsewhere (tests, local runs without it) the cache is skipped.
function edgeCache(): Cache | null {
  const store = (globalThis as { caches?: { default?: Cache } }).caches;
  return store?.default ?? null;
}

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

// The workspace that holds a public token, and what the token opens there; null when either is unknown.
async function resolvePublic(c: Ctx, token: string): Promise<{ workspaceId: string; resolved: ResolvedShare } | null> {
  const link = await findPublicLink(c.env, token, "share");
  if (!link) return null;
  const resolved = await getWorkspaceStub(c.env, link.workspaceId).shares.resolveShare(token);
  return resolved ? { workspaceId: link.workspaceId, resolved } : null;
}

function recordView(c: Ctx, workspaceId: string, share: { id: string; lastViewedAt: number | null }) {
  const write = getWorkspaceStub(c.env, workspaceId)
    .shares.touchShare({ id: share.id, lastViewedAt: share.lastViewedAt })
    .catch((error) => logger.warn("Could not record a share view", { shareId: share.id }, error));
  try {
    c.executionCtx.waitUntil(write);
  } catch {
    // No execution context (tests): the write still runs.
  }
}

// The link as events carry it: never its path, which holds the token.
function shareRecord(share: Share): ShareRecord {
  const { id, dashboardId, widgetId, createdAt, createdBy, lastEditedBy, expiresAt, lastViewedAt } = share;
  return { id, dashboardId, widgetId, createdAt, createdBy, lastEditedBy, expiresAt, lastViewedAt };
}

// A public view, by anyone with the link. The request has no workspace of its own: the link's is used.
function emitView(c: Ctx, workspaceId: string, share: { id: string; dashboardId: string }, widgetId: string | null) {
  void emitEvent(c, {
    type: "dashboard_share.viewed",
    origin: "public",
    actor: { type: "anonymous" },
    workspaceId,
    resource: { type: "dashboard_share", id: share.id },
    data: { dashboardId: share.dashboardId, widgetId },
  });
}

export function registerSharesRoutes(app: OpenAPIHono<RouteEnv>, { authorize }: RouteAuth) {
  // ---------- owner ----------

  // A share link is a bearer credential to the dashboard's data. An API key with the dashboards scopes
  // already reads everything a link would expose, so it may manage links like a UI session.
  const read = [authorize([PermissionScopes.DASHBOARDS_READ])];
  const write = [authorize([PermissionScopes.DASHBOARDS_WRITE])];

  app.openapi(
    createRoute({
      operationId: "dashboards.shares.list",
      method: "get",
      path: "/api/v1/dashboards/{workspaceId}/{id}/shares",
      middleware: read,
      tags: ["Dashboards"],
      summary: "List a dashboard's live public links (its own and its widgets')",
      security: [{ apiKey: [] }],
      request: { params: dashboardParam },
      responses: { 200: json(z.object({ shares: z.array(zShare) }), "Shares"), ...errors },
    }),
    async (c) => c.json({ shares: await workspaceStub(c).shares.listShares(c.req.valid("param").id) }, 200),
  );

  app.openapi(
    createRoute({
      operationId: "dashboards.shares.create",
      method: "post",
      path: "/api/v1/dashboards/{workspaceId}/{id}/shares",
      middleware: write,
      tags: ["Dashboards"],
      summary: "Turn on a public link to the dashboard, or to one widget",
      description: "Returns the live link when there already is one (200); otherwise creates it (201). Anyone with the link sees the data.",
      security: [{ apiKey: [] }],
      request: { params: dashboardParam, ...body(zCreateShare) },
      responses: { 200: json(zShare, "The existing link"), 201: json(zShare, "A new link"), ...errors },
    }),
    async (c) => {
      const input = c.req.valid("json");
      const { share, created } = await workspaceStub(c).shares.createShare({
        dashboardId: c.req.valid("param").id,
        widgetId: input.widgetId ?? null,
        expiresAt: input.expiresAt ?? null,
        createdBy: actorId(c),
      });
      if (created) void emitEvent(c, { type: "dashboard_share.created", resource: { type: "dashboard_share", id: share.id }, data: { share: shareRecord(share) } });
      return created ? c.json(share, 201) : c.json(share, 200);
    },
  );

  app.openapi(
    createRoute({
      operationId: "dashboards.shares.update",
      method: "patch",
      path: "/api/v1/dashboards/{workspaceId}/{id}/shares/{shareId}",
      middleware: write,
      tags: ["Dashboards"],
      summary: "Change when a public link expires",
      security: [{ apiKey: [] }],
      request: { params: shareParam, ...body(zEditShare) },
      responses: { 200: json(zShare, "Share"), ...errors },
    }),
    async (c) => {
      const { id, shareId } = c.req.valid("param");
      const share = await workspaceStub(c).shares.setShareExpiry(id, shareId, c.req.valid("json").expiresAt, actorId(c));
      void emitEvent(c, { type: "dashboard_share.updated", resource: { type: "dashboard_share", id: share.id }, data: { share: shareRecord(share) } });
      return c.json(share, 200);
    },
  );

  app.openapi(
    createRoute({
      operationId: "dashboards.shares.rotate",
      method: "post",
      path: "/api/v1/dashboards/{workspaceId}/{id}/shares/{shareId}/rotate",
      middleware: write,
      tags: ["Dashboards"],
      summary: "Replace a public link with a new one; the old link stops working",
      security: [{ apiKey: [] }],
      request: { params: shareParam },
      responses: { 200: json(zShare, "The new link"), ...errors },
    }),
    async (c) => {
      const { id, shareId } = c.req.valid("param");
      const share = await workspaceStub(c).shares.rotateShare(id, shareId, actorId(c));
      void emitEvent(c, { type: "dashboard_share.rotated", resource: { type: "dashboard_share", id: share.id }, data: { share: shareRecord(share) } });
      return c.json(share, 200);
    },
  );

  app.openapi(
    createRoute({
      operationId: "dashboards.shares.revoke",
      method: "delete",
      path: "/api/v1/dashboards/{workspaceId}/{id}/shares/{shareId}",
      middleware: write,
      tags: ["Dashboards"],
      summary: "Turn off a public link",
      description: "Needs dashboards:write, like turning a link on: revoking a link deletes nothing.",
      security: [{ apiKey: [] }],
      request: { params: shareParam },
      responses: { 200: ok, ...errors },
    }),
    async (c) => {
      const { id, shareId } = c.req.valid("param");
      const stub = workspaceStub(c);
      const share = (await stub.shares.listShares(id)).find((candidate) => candidate.id === shareId);
      await stub.shares.revokeShare(id, shareId, actorId(c));
      if (share) void emitEvent(c, { type: "dashboard_share.deleted", resource: { type: "dashboard_share", id: shareId }, data: { share: shareRecord(share) } });
      return c.json({ ok: true as const }, 200);
    },
  );

  // ---------- public (no auth) ----------

  app.get("/api/public/shares/:token", async (c) => {
    const token = c.req.param("token");
    const tokenHash = await sha256(token);
    if (await limited(c, tokenHash)) return c.json({ message: "Too many requests. Wait a minute and try again." }, 429, publicHeaders);
    const found = await resolvePublic(c, token);
    if (!found) return notFound(c);
    recordView(c, found.workspaceId, found.resolved.share);
    emitView(c, found.workspaceId, found.resolved.share, null);
    const { dashboard, widgets, share } = found.resolved;
    const embedded = share.widgetId === null ? null : widgets[0];
    return c.json(
      {
        kind: embedded ? ("widget" as const) : ("dashboard" as const),
        name: embedded ? embedded.title : dashboard.name,
        description: embedded ? null : dashboard.description,
        defaultRange: dashboard.defaultRange,
        widgets: widgets.map(({ id, title, type, width }) => ({ id, title, type, width })),
      },
      200,
      publicHeaders,
    );
  });

  app.get("/api/public/shares/:token/widgets/:widgetId/data", async (c) => {
    const token = c.req.param("token");
    const widgetId = c.req.param("widgetId");
    const tokenHash = await sha256(token);
    if (await limited(c, tokenHash)) return c.json({ message: "Too many requests. Wait a minute and try again." }, 429, publicHeaders);
    const found = await resolvePublic(c, token);
    const resolved = found?.resolved;
    // A widget link only serves its own widget, and a dashboard link only its dashboard's widgets.
    const widget = resolved?.widgets.find((candidate) => candidate.id === widgetId);
    if (!found || !resolved || !widget) return notFound(c);
    // A list shows individual events (log lines, attributes); a public link shows aggregates only.
    if (widget.type === "list") return c.json({ message: "Lists of events are not shown on public links." }, 403, publicHeaders);

    const now = Date.now();
    const { last, from, to } = c.req.query();
    const window = resolveShareWindow({ last, from, to }, resolved.dashboard.defaultRange, now);
    recordView(c, found.workspaceId, resolved.share);
    emitView(c, found.workspaceId, resolved.share, widgetId);

    const cache = edgeCache();
    const cacheKey = new Request(`https://share-cache.loglane.internal/${tokenHash}/${encodeURIComponent(widgetId)}/${window.from}-${window.to}`);
    const hit = cache ? await cache.match(cacheKey).catch(() => undefined) : undefined;
    if (hit) return new Response(hit.body, { status: 200, headers: { "content-type": "application/json", ...publicHeaders, "X-Share-Cache": "hit" } });

    let calculations: unknown;
    try {
      const request = buildQueryRequest({ ...widget.query, range: { kind: "absolute", ...window } }, { now });
      calculations = (await runQuery(engineDeps(c.env), { ...request, workspaceId: found.workspaceId })).calculations ?? [];
    } catch (error) {
      // The viewer is not the owner: say that the chart failed, not why.
      logger.error("A shared widget's query failed", { shareId: resolved.share.id, widgetId }, error);
      const status = error instanceof Exception && error.statusCode < 500 ? 400 : 502;
      return c.json({ message: "This chart could not be loaded." }, status, publicHeaders);
    }

    const payload = JSON.stringify({ calculations, from: window.from, to: window.to });
    if (cache) {
      const stored = new Response(payload, { headers: { "content-type": "application/json", "Cache-Control": `public, max-age=${SHARE_CACHE_SECONDS}` } });
      const put = cache.put(cacheKey, stored).catch(() => {});
      try {
        c.executionCtx.waitUntil(put);
      } catch {
        await put;
      }
    }
    return new Response(payload, { status: 200, headers: { "content-type": "application/json", ...publicHeaders, "X-Share-Cache": "miss" } });
  });
}
