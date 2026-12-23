import { emitEvent } from "../events";
import type { Snapshot } from "@loglane/durable-workspaces/models/snapshots";
import type { SnapshotRecord } from "@loglane/internal-events";
import { getWorkspace } from "@loglane/store/workspaces";
import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import type { Context } from "hono";
import { Exception } from "@loglane/core";
import * as logger from "@loglane/core/logger";
import type { EventsSnapshotDocument, ResultsSnapshotDocument, SnapshotDocument } from "@loglane/durable-workspaces/models";
import { isEventsSnapshot, newSnapshotId } from "@loglane/durable-workspaces/operations/snapshots";
import { getWorkspaceStub } from "@loglane/durable-workspaces/stub";
import { zCreateSnapshot, zEditSnapshot, zSnapshot } from "@loglane/durable-workspaces/zod/snapshots";
import { PermissionScopes } from "@loglane/store/permissions";
import { findPublicLink } from "@loglane/store/public-links";
import { buildQueryRequest, type ExplorerQuery, type ExplorerView, MAX_RANGE_MS, sanitizeExplorerQuery } from "@loglane/telemetry/explorer";
import type { FilterNode, OutlierSelection, PatternCapture, PatternResult, QueryRequest, TelemetryEvent } from "@loglane/telemetry/query";
import { authenticate } from "../auth";
import type { Bindings, Principal } from "../bindings";
import { engineDeps } from "../engine/deps";
import { runOutliers } from "../engine/outliers";
import { runPatternTokens } from "../engine/pattern-tokens";
import { MAX_EVENTS_LIMIT, runQuery } from "../engine/run-query";
import { isAuthorisedForWorkspace } from "../middleware/authorize";
import { actorId, workspaceStub } from "../workspace";
import { body, errors as commonErrors, json, ok, workspaceAnd, workspaceParam } from "./openapi";
import type { RouteAuth, RouteEnv } from "./types";

// Shared query results: frozen when shared, kept in R2, served back by link for as long as the link lives.
// A snapshot holds a query's results, or one trace's or one request's events (its `kind`).
//
// Creating one runs the query's calculations again over the absolute window the sharer was looking at,
// and the Outliers comparison if one was open, on the server: the link shows what the data said, not
// what a client claimed. The results go to the SNAPSHOTS bucket and outlast the telemetry's retention.
// Revoking deletes them.
//
// Results freeze every tab of Explore, not only the charts: the requests, the traces, the first page of raw
// events, and the markers on the charts. A snapshot carries a description, free-form text from the sharer.
//
// The results live in R2 under the workspace's own prefix (`snapshotKey`), so two workspaces never share a key.
//
// The public route finds the token's workspace in the DO index, then serves `public` snapshots to anyone
// with the link and `members` snapshots only to a member of that workspace (a session, or an API key of the
// workspace, holding snapshots:read). Every viewer sees the query behind the results, read-only; `member` says whether
// they may also open it (or the trace or request) live in the app.

export const SNAPSHOT_MAX_BYTES = 20 * 1024 * 1024;
// The most events a trace or request snapshot keeps, as many as the trace page reads.
export const SNAPSHOT_MAX_EVENTS = 2000;
// What a results snapshot keeps of Explore's lists. More than a page of Explore, since a snapshot cannot load
// more: the latest requests (the engine's most), traces and raw events in the window.
export const SNAPSHOT_REQUESTS = 100;
export const SNAPSHOT_TRACES = 100;
export const SNAPSHOT_RAW_EVENTS = 500;
// The listed traces' own spans and logs, so a trace opens inside the snapshot: read newest first, in batches
// of at most 100 traces (the engine's longest list) and 1,500 spans (leaving room for their logs under a
// read's 2,000 events), until SNAPSHOT_TRACE_SPANS spans. A trace whose spans did not all come back is left out.
export const SNAPSHOT_TRACE_SPANS = 6000;
const TRACE_BATCH = { traces: 100, spans: 1500 };
// Each listed pattern's newest events, so it opens inside the snapshot with its tokens. Read a few patterns
// at a time, two reads each.
export const SNAPSHOT_PATTERN_EVENTS = 100;
const PATTERN_READS_AT_ONCE = 5;

// The query's own filters, kept whole as one group, and the pattern's filter: the events of the query that
// match the pattern, whether the query's filters combine with "and" or "or".
export function withPatternFilter(request: QueryRequest, pattern: PatternResult): QueryRequest {
  const parameters = request.parameters ?? {};
  const own = parameters.filters ?? [];
  const filters: FilterNode[] = own.length ? [{ kind: "group", filterCombination: parameters.filterCombination ?? "and", filters: own }, pattern.filter] : [pattern.filter];
  return { ...request, parameters: { ...parameters, filters, filterCombination: "and" } };
}

export function traceBatches(traces: Array<{ traceId: string; spans: number; traceStartMs: number }>): string[][] {
  const batches: string[][] = [];
  let current: string[] = [];
  let spans = 0;
  let total = 0;
  for (const trace of [...traces].sort((a, b) => b.traceStartMs - a.traceStartMs)) {
    if (trace.spans > TRACE_BATCH.spans) continue;
    if (total + trace.spans > SNAPSHOT_TRACE_SPANS) break;
    if (current.length >= TRACE_BATCH.traces || spans + trace.spans > TRACE_BATCH.spans) {
      batches.push(current);
      current = [];
      spans = 0;
    }
    current.push(trace.traceId);
    spans += trace.spans;
    total += trace.spans;
  }
  if (current.length) batches.push(current);
  return batches;
}

const errors = { ...commonErrors, 503: { description: "Snapshots are not set up" } } as const;
const idParam = workspaceAnd({ id: z.string().min(1).max(128) });

// The R2 key of a snapshot's results: under its workspace, and not derived from the token, so the bucket's
// listing reveals no link.
export const snapshotPrefix = (workspaceId: string) => `snapshots/${workspaceId}/`;
export const snapshotKey = (workspaceId: string, id: string) => `${snapshotPrefix(workspaceId)}${id}.json`;

function bucket(env: Bindings): R2Bucket {
  if (!env.SNAPSHOTS) {
    throw new Exception("Sharing results is not set up: the api worker has no SNAPSHOTS bucket. Run `loglane deploy` to add it.", 503, { code: "snapshots_not_configured" });
  }
  return env.SNAPSHOTS;
}

export type CaptureInput = { workspaceId: string; query: ExplorerQuery; range: { from: number; to: number }; outliers: { selection: OutlierSelection } | null };

// Runs what a snapshot freezes, in one workspace's telemetry. Replaceable in tests, which have no lake to query.
export type EventsCaptureInput = { workspaceId: string; kind: "trace" | "request"; subject: string; range: { from: number; to: number } };

export const snapshotCapture = {
  // Every event that carries the trace id or request id, in the window.
  async events(env: Bindings, input: EventsCaptureInput): Promise<{ events: TelemetryEvent[]; truncated: boolean }> {
    const key = input.kind === "trace" ? "$metadata.traceId" : "$metadata.requestId";
    const result = await runQuery(engineDeps(env), {
      workspaceId: input.workspaceId,
      view: "events",
      timeframe: input.range,
      parameters: { filters: [{ key, type: "string", operation: "eq", value: input.subject }] },
      limit: SNAPSHOT_MAX_EVENTS,
    });
    const events = result.events?.events ?? [];
    return { events, truncated: result.events?.hasMore ?? false };
  },
  // Every tab of Explore over the window: the calculations (and the Outliers comparison), the requests, the
  // traces and the first page of raw events, each as Explore runs it, and the markers drawn on their charts.
  // The listed traces' events, by trace id; only traces whose every span came back.
  async traceEvents(
    env: Bindings,
    workspaceId: string,
    traces: Array<{ traceId: string; spans: number; traceStartMs: number }>,
    range: { from: number; to: number },
  ): Promise<Record<string, TelemetryEvent[]>> {
    const deps = engineDeps(env);
    const reads = await Promise.all(
      traceBatches(traces).map((ids) =>
        runQuery(deps, {
          workspaceId,
          view: "events",
          timeframe: range,
          parameters: { filters: [{ key: "$metadata.traceId", type: "string", operation: "in", value: ids.join(",") }] },
          limit: SNAPSHOT_MAX_EVENTS,
        }),
      ),
    );
    // A client names its traces, so an id can be "constructor": a Map, not an object, while they are gathered.
    const byTrace = new Map<string, TelemetryEvent[]>();
    for (const event of reads.flatMap((read) => read.events?.events ?? [])) {
      const id = event.$metadata.traceId;
      if (!id) continue;
      const events = byTrace.get(id);
      if (events) events.push(event);
      else byTrace.set(id, [event]);
    }
    const expected = new Map(traces.map((trace) => [trace.traceId, trace.spans]));
    for (const [id, events] of byTrace) {
      if (events.filter((event) => event.$metadata.type === "span").length < (expected.get(id) ?? Number.POSITIVE_INFINITY)) byTrace.delete(id);
    }
    return Object.fromEntries(byTrace);
  },
  // Each pattern's newest events and tokens, in the patterns' order; null for a pattern whose reads failed.
  async patternDetails(env: Bindings, workspaceId: string, patterns: PatternResult[], request: QueryRequest): Promise<Array<PatternCapture | null>> {
    const deps = engineDeps(env);
    const parameters = request.parameters ?? {};
    const capture = async (pattern: PatternResult): Promise<PatternCapture | null> => {
      try {
        const [events, tokens] = await Promise.all([
          runQuery(deps, { ...withPatternFilter(request, pattern), workspaceId, limit: SNAPSHOT_PATTERN_EVENTS }),
          runPatternTokens(deps, {
            workspaceId,
            timeframe: request.timeframe,
            datasets: parameters.datasets,
            filters: parameters.filters,
            filterCombination: parameters.filterCombination,
            needle: parameters.needle,
            pattern: pattern.pattern,
            field: pattern.field,
          }),
        ]);
        const page = events.events;
        return { events: { events: page?.events ?? [], series: page?.series ?? [], count: page?.count ?? 0, hasMore: page?.hasMore ?? false }, tokens };
      } catch (error) {
        logger.warn("A snapshot could not freeze a pattern's events", {}, error);
        return null;
      }
    };
    const details: Array<PatternCapture | null> = [];
    for (let start = 0; start < patterns.length; start += PATTERN_READS_AT_ONCE) {
      details.push(...(await Promise.all(patterns.slice(start, start + PATTERN_READS_AT_ONCE).map(capture))));
    }
    return details;
  },
  async run(
    env: Bindings,
    input: CaptureInput,
  ): Promise<Pick<ResultsSnapshotDocument, "calculations" | "outliers" | "requests" | "traces" | "events" | "patterns" | "patternDetails" | "markers" | "capped" | "traceEvents">> {
    const deps = engineDeps(env);
    const { workspaceId } = input;
    const now = Date.now();
    const range = { kind: "absolute" as const, ...input.range };
    const requestFor = (view: ExplorerView, limit?: number) => {
      const built = { ...buildQueryRequest({ ...input.query, view, range }, { now }), workspaceId };
      return limit ? { ...built, limit } : built;
    };
    const request = requestFor("calculations");
    const [result, outliers, requests, traces, events, patterns, markers] = await Promise.all([
      input.query.calculations.length ? runQuery(deps, request) : Promise.resolve({ calculations: [] }),
      input.outliers
        ? runOutliers(deps, {
            workspaceId,
            timeframe: request.timeframe,
            datasets: request.parameters?.datasets,
            filters: request.parameters?.filters,
            filterCombination: request.parameters?.filterCombination,
            needle: request.parameters?.needle,
            selection: input.outliers.selection,
          })
        : Promise.resolve(null),
      runQuery(deps, requestFor("invocations", SNAPSHOT_REQUESTS)),
      runQuery(deps, requestFor("traces", SNAPSHOT_TRACES)),
      runQuery(deps, requestFor("events", SNAPSHOT_RAW_EVENTS)),
      runQuery(deps, requestFor("patterns")),
      getWorkspaceStub(env, workspaceId).markers.listMarkers({ from: input.range.from, to: input.range.to, limit: 500 }),
    ]);
    const page = events.events;
    const invocations = requests.invocations ?? {};
    const traceList = traces.traces ?? [];
    // A full list may have left older ones out. The requests' events are read together, at most
    // MAX_EVENTS_LIMIT of them: a full read may have cut the oldest requests short.
    const requestEvents = Object.values(invocations).reduce((sum, list) => sum + list.length, 0);
    const patternList = patterns.patterns ?? [];
    const [traceEvents, patternDetails] = await Promise.all([
      traceList.length ? snapshotCapture.traceEvents(env, workspaceId, traceList, input.range) : Promise.resolve({}),
      patternList.length ? snapshotCapture.patternDetails(env, workspaceId, patternList, requestFor("events")) : Promise.resolve([]),
    ]);
    return {
      traceEvents,
      calculations: result.calculations ?? [],
      outliers: outliers && input.outliers ? { selection: input.outliers.selection, result: outliers } : null,
      requests: invocations,
      traces: traceList,
      events: { events: page?.events ?? [], series: page?.series ?? [], count: page?.count ?? 0, hasMore: page?.hasMore ?? false },
      patterns: patternList,
      patternDetails,
      markers,
      capped: { requests: Object.keys(invocations).length >= SNAPSHOT_REQUESTS, traces: traceList.length >= SNAPSHOT_TRACES, requestEvents: requestEvents >= MAX_EVENTS_LIMIT },
    };
  },
};

function checkRange(range: { from: number; to: number }, now: number) {
  if (range.from >= range.to) throw new Exception("The range must start before it ends.", 400);
  if (range.to - range.from > MAX_RANGE_MS) throw new Exception("A snapshot covers at most 90 days.", 400);
  if (range.to > now + 5 * 60_000) throw new Exception("The range must not end in the future.", 400);
}

type Ctx = Context<RouteEnv>;
const publicHeaders = { "Referrer-Policy": "no-referrer", "X-Robots-Tag": "noindex", "Cache-Control": "no-store" };
const notFound = (c: Ctx) => c.json({ message: "This link does not exist or has been turned off." }, 404, publicHeaders);

async function limited(c: Ctx, token: string): Promise<boolean> {
  const limiter = c.env.SHARE_RATE_LIMITER;
  if (!limiter) return false;
  const ip = c.req.header("cf-connecting-ip") ?? "unknown";
  try {
    const { success } = await limiter.limit({ key: `${ip}:q:${token.slice(-16)}` });
    return !success;
  } catch (error) {
    logger.warn("Share rate limiter unavailable; allowing request", {}, error);
    return false;
  }
}

function later(c: Ctx, task: Promise<unknown>) {
  try {
    c.executionCtx.waitUntil(task);
  } catch {
    // No execution context (tests): the task still runs.
  }
}

// Whether the viewer of a `members` snapshot belongs to its workspace: a session of a member, or an API key
// of that workspace, holding snapshots:read.
async function isMemberViewer(env: Bindings, principal: Principal | null, workspaceId: string): Promise<boolean> {
  if (!principal) return false;
  const apiKey = principal.method === "api-key" ? principal.apiKey : null;
  if (apiKey && apiKey.workspaceId !== workspaceId) return false;
  const check = await isAuthorisedForWorkspace(env, { workspaceId, userId: principal.user.id, apiKey, scopes: [PermissionScopes.SNAPSHOTS_READ] });
  return check.error === null;
}

// The snapshot as events carry it: never its path, which holds the token.
function snapshotRecord(snapshot: Snapshot): SnapshotRecord {
  const { path: _path, tokenHint: _hint, ...record } = snapshot;
  return record;
}

export function registerSnapshotsRoutes(app: OpenAPIHono<RouteEnv>, { authorize }: RouteAuth) {
  // ---------- owner ----------

  app.openapi(
    createRoute({
      operationId: "snapshots.list",
      method: "get",
      path: "/api/v1/snapshots/{workspaceId}",
      middleware: [authorize([PermissionScopes.SNAPSHOTS_READ])],
      tags: ["Snapshots"],
      summary: "List the workspace's shared query results that still open",
      security: [{ apiKey: [] }],
      request: { params: workspaceParam },
      responses: { 200: json(z.object({ snapshots: z.array(zSnapshot) }), "Snapshots"), ...errors },
    }),
    async (c) => c.json({ snapshots: await workspaceStub(c).snapshots.listSnapshots() }, 200),
  );

  app.openapi(
    createRoute({
      operationId: "snapshots.create",
      method: "post",
      path: "/api/v1/snapshots/{workspaceId}",
      middleware: [authorize([PermissionScopes.SNAPSHOTS_WRITE])],
      tags: ["Snapshots"],
      summary: "Freeze a query's results, a trace or a request behind a link",
      description:
        "`results` (the default kind) runs the query over `range` as each Explore tab does (calculations, requests, traces, raw events), with the Outliers comparison when given and the markers in the window. `trace` and `request` read every event with that trace id or request id in `range`. What was read is stored and the link returned; it is kept until the link expires or is turned off, past the telemetry's retention.",
      security: [{ apiKey: [] }],
      request: { params: workspaceParam, ...body(zCreateSnapshot) },
      responses: { 201: json(zSnapshot, "The new snapshot"), ...errors },
    }),
    async (c) => {
      const input = c.req.valid("json");
      const workspaceId = c.get("workspace").id;
      const store = bucket(c.env);
      const now = Date.now();
      checkRange(input.range, now);
      let document: SnapshotDocument;
      if (input.kind === "trace" || input.kind === "request") {
        const subject = input.kind === "trace" ? input.traceId : input.requestId;
        const captured = await snapshotCapture.events(c.env, { workspaceId, kind: input.kind, subject, range: input.range });
        if (!captured.events.length)
          throw new Exception(input.kind === "trace" ? "No span or log of this trace arrived in that window." : "No event of this request arrived in that window.", 400);
        document = { v: 1, kind: input.kind, title: input.title, capturedAt: now, range: input.range, subject, ...captured } satisfies EventsSnapshotDocument;
      } else {
        const query = sanitizeExplorerQuery(input.query);
        const outliers = input.outliers ? { selection: input.outliers.selection } : null;
        if (outliers && (outliers.selection.from < input.range.from || outliers.selection.to > input.range.to || outliers.selection.from >= outliers.selection.to)) {
          throw new Exception("The Outliers selection must lie inside the range.", 400);
        }
        const captured = await snapshotCapture.run(c.env, { workspaceId, query, range: input.range, outliers });
        document = {
          v: 1,
          kind: "results",
          title: input.title,
          capturedAt: now,
          range: input.range,
          query: { ...query, range: { kind: "absolute", ...input.range } },
          ...captured,
        } satisfies ResultsSnapshotDocument;
      }
      let payload = JSON.stringify(document);
      let sizeBytes = new TextEncoder().encode(payload).byteLength;
      // The traces' spans and the patterns' events are the extra: past the limit, the snapshot keeps the rest
      // without them.
      if (sizeBytes > SNAPSHOT_MAX_BYTES && !isEventsSnapshot(document) && (document.traceEvents || document.patternDetails)) {
        document = { ...document, traceEvents: {}, patternDetails: [] };
        payload = JSON.stringify(document);
        sizeBytes = new TextEncoder().encode(payload).byteLength;
      }
      if (sizeBytes > SNAPSHOT_MAX_BYTES) {
        throw new Exception(
          isEventsSnapshot(document)
            ? "This is too large to share as a snapshot. Copy its link instead."
            : "These results are too large to share. Narrow the query or group by fewer values.",
          400,
        );
      }

      // The object first, then the row: a row never points at missing results.
      const id = newSnapshotId();
      const key = snapshotKey(workspaceId, id);
      await store.put(key, payload, { httpMetadata: { contentType: "application/json" }, customMetadata: { snapshotId: id } });
      try {
        const snapshot = await workspaceStub(c).snapshots.recordSnapshot({
          id,
          title: input.title,
          description: input.description ?? null,
          kind: document.kind ?? "results",
          visibility: input.visibility,
          sizeBytes,
          range: input.range,
          hasOutliers: !isEventsSnapshot(document) && document.outliers !== null,
          expiresAt: input.expiresAt ?? null,
          createdBy: actorId(c),
        });
        void emitEvent(c, { type: "query_snapshot.created", resource: { type: "query_snapshot", id: snapshot.id }, data: { snapshot: snapshotRecord(snapshot) } });
        return c.json(snapshot, 201);
      } catch (error) {
        await store.delete(key).catch(() => {});
        throw error;
      }
    },
  );

  app.openapi(
    createRoute({
      operationId: "snapshots.update",
      method: "patch",
      path: "/api/v1/snapshots/{workspaceId}/{id}",
      middleware: [authorize([PermissionScopes.SNAPSHOTS_WRITE])],
      tags: ["Snapshots"],
      summary: "Rename a snapshot, or change who can open it and until when",
      security: [{ apiKey: [] }],
      request: { params: idParam, ...body(zEditSnapshot) },
      responses: { 200: json(zSnapshot, "Snapshot"), ...errors },
    }),
    async (c) => {
      const snapshot = await workspaceStub(c).snapshots.updateSnapshot(c.req.valid("param").id, { ...c.req.valid("json"), editedBy: actorId(c) });
      void emitEvent(c, { type: "query_snapshot.updated", resource: { type: "query_snapshot", id: snapshot.id }, data: { snapshot: snapshotRecord(snapshot) } });
      return c.json(snapshot, 200);
    },
  );

  app.openapi(
    createRoute({
      operationId: "snapshots.delete",
      method: "delete",
      path: "/api/v1/snapshots/{workspaceId}/{id}",
      middleware: [authorize([PermissionScopes.SNAPSHOTS_DELETE])],
      tags: ["Snapshots"],
      summary: "Turn off a snapshot's link and delete its results",
      security: [{ apiKey: [] }],
      request: { params: idParam },
      responses: { 200: ok, ...errors },
    }),
    async (c) => {
      const { id } = c.req.valid("param");
      const stub = workspaceStub(c);
      const snapshot = (await stub.snapshots.listSnapshots()).find((candidate) => candidate.id === id);
      await stub.snapshots.revokeSnapshot(id, actorId(c));
      if (snapshot) void emitEvent(c, { type: "query_snapshot.deleted", resource: { type: "query_snapshot", id }, data: { snapshot: snapshotRecord(snapshot) } });
      const objectKey = snapshotKey(c.get("workspace").id, id);
      // The link is already off; a failed delete leaves an orphan object nobody can reach, so it is logged, not raised.
      await c.env.SNAPSHOTS?.delete(objectKey).catch((error) => logger.error("Could not delete a snapshot's results", { objectKey }, error));
      return c.json({ ok: true as const }, 200);
    },
  );

  // ---------- public (the token is the credential; `members` also needs a session) ----------

  app.get("/api/public/snapshots/:token", async (c) => {
    const token = c.req.param("token");
    if (await limited(c, token)) return c.json({ message: "Too many requests. Wait a minute and try again." }, 429, publicHeaders);
    const link = await findPublicLink(c.env, token, "snapshot");
    if (!link) return notFound(c);
    const stub = getWorkspaceStub(c.env, link.workspaceId);
    const row = await stub.snapshots.resolveSnapshot(token);
    if (!row) return notFound(c);
    const viewer = await authenticate(c.req.raw, c.env);
    const member = await isMemberViewer(c.env, viewer, link.workspaceId);
    if (row.visibility === "members" && !member) return c.json({ message: "Sign in to open this snapshot.", code: "sign_in_required" }, 401, publicHeaders);

    const object = await c.env.SNAPSHOTS?.get(snapshotKey(link.workspaceId, row.id));
    if (!object) {
      logger.error("A live snapshot has no results", { snapshotId: row.id });
      return notFound(c);
    }
    const document = (await object.json()) as SnapshotDocument;
    // Never the token: the resource is the snapshot's id. A signed-in member is named; anyone else is anonymous.
    void emitEvent(c, {
      type: "query_snapshot.viewed",
      origin: "public",
      actor:
        !member || !viewer
          ? { type: "anonymous" }
          : viewer.method === "api-key"
            ? { type: "api_key", id: viewer.apiKey.id, userId: viewer.user.id, email: viewer.user.email, name: viewer.user.name }
            : { type: "user", id: viewer.user.id, email: viewer.user.email, name: viewer.user.name },
      workspaceId: link.workspaceId,
      resource: { type: "query_snapshot", id: row.id },
      data: { public: true, member, kind: document.kind ?? "results" },
    });
    later(
      c,
      stub.snapshots.touchSnapshot({ id: row.id, lastViewedAt: row.lastViewedAt }).catch((error) => logger.warn("Could not record a snapshot view", { snapshotId: row.id }, error)),
    );
    // Members get the workspace's slug, so "Open in Explorer" and trace links go to the right workspace.
    const workspaceSlug = member ? ((await getWorkspace(c.env, link.workspaceId))?.slug ?? null) : null;
    const common = { title: row.title, description: row.description, visibility: row.visibility, capturedAt: document.capturedAt, range: document.range, member, workspaceSlug };
    if (isEventsSnapshot(document)) {
      // The events are the snapshot. Members also get the id, to open the live trace or request.
      return c.json({ ...common, kind: document.kind, events: document.events, truncated: document.truncated, subject: member ? document.subject : null }, 200, publicHeaders);
    }
    return c.json(
      {
        ...common,
        kind: "results" as const,
        calculations: document.calculations,
        outliers: document.outliers,
        query: document.query,
        requests: document.requests ?? null,
        traces: document.traces ?? null,
        events: document.events ?? null,
        patterns: document.patterns ?? null,
        patternDetails: document.patternDetails ?? [],
        markers: document.markers ?? [],
        capped: document.capped ?? null,
        traceEvents: document.traceEvents ?? {},
      },
      200,
      publicHeaders,
    );
  });
}
