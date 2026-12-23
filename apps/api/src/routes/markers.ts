import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import { Exception } from "@loglane/core";
import { type Marker, MAX_MARKER_LIMIT } from "@loglane/durable-workspaces/operations/markers";
import { zCreateMarker, zEditMarker, zListMarkersQuery, zMarker, zPreviousMarkerQuery } from "@loglane/durable-workspaces/zod/markers";
import { PermissionScopes } from "@loglane/store/permissions";
import { actorId, workspaceStub } from "../workspace";
import { emitEvent } from "../events";
import { body, errors, json, workspaceAnd, workspaceParam } from "./openapi";
import type { RouteAuth, RouteEnv } from "./types";

// A workspace's markers: deploys, releases, incidents and other moments drawn on every time chart. CI
// creates them with an API key (POST /api/v1/markers/{workspaceId} right after a deploy); people add and
// edit them on the Markers page.
const conflict = { 409: { description: "Changed since it was read (`code: version_conflict`)" } } as const;
const idParam = workspaceAnd({ id: z.string().min(1).max(128) });
const markerBody = z.object({ marker: zMarker });

export const DEFAULT_MARKER_WINDOW_MS = 24 * 3600_000;

// The window a list covers: `last` milliseconds up to now, or `from`..`to`, or the last day by default.
export function markerWindow(query: { last?: number; from?: number; to?: number }, now = Date.now()): { from: number; to: number } {
  if (query.last !== undefined) return { from: now - query.last, to: now };
  if (query.from === undefined && query.to === undefined) return { from: now - DEFAULT_MARKER_WINDOW_MS, to: now };
  if (query.from === undefined || query.to === undefined) throw new Exception("Pass both from and to, or last.", 400);
  if (query.from > query.to) throw new Exception("from must be before to.", 400, { from: query.from, to: query.to });
  return { from: query.from, to: query.to };
}

// The latest marker before `marker` with the same service (none matches none) and, unless
// `anyEnvironment`, the same environment; markers that start at the same moment are ordered by id. The
// workspace object does not expose previousMarker over RPC, so this picks it from the newest markers
// that started up to this one.
export function pickPreviousMarker(marker: Pick<Marker, "id" | "service" | "environment" | "startTime">, candidates: Marker[], anyEnvironment: boolean): Marker | null {
  return (
    candidates.find(
      (m) =>
        m.id !== marker.id &&
        m.service === marker.service &&
        (anyEnvironment || m.environment === marker.environment) &&
        (m.startTime < marker.startTime || (m.startTime === marker.startTime && m.id < marker.id)),
    ) ?? null
  );
}

export function registerMarkersRoutes(app: OpenAPIHono<RouteEnv>, { authorize }: RouteAuth) {
  app.openapi(
    createRoute({
      operationId: "markers.list",
      method: "get",
      path: "/api/v1/markers/{workspaceId}",
      middleware: [authorize([PermissionScopes.MARKERS_READ])],
      tags: ["Markers"],
      summary: "List markers in a time window, newest first",
      description:
        "Pass `last` (milliseconds up to now) or `from` and `to`; the default is the last day. Ranges that overlap the window are included. `service`, `type`, `environment`, `status` and `source` narrow it down.",
      security: [{ apiKey: [] }],
      request: { params: workspaceParam, query: zListMarkersQuery },
      responses: { 200: json(z.object({ markers: z.array(zMarker) }), "Markers"), ...errors },
    }),
    async (c) => {
      const query = c.req.valid("query");
      const { last: _last, from: _from, to: _to, ...filters } = query;
      const markers = await workspaceStub(c).markers.listMarkers({ ...markerWindow(query), ...filters });
      return c.json({ markers }, 200);
    },
  );

  app.openapi(
    createRoute({
      operationId: "markers.get",
      method: "get",
      path: "/api/v1/markers/{workspaceId}/{id}",
      middleware: [authorize([PermissionScopes.MARKERS_READ])],
      tags: ["Markers"],
      summary: "Get a marker",
      security: [{ apiKey: [] }],
      request: { params: idParam },
      responses: { 200: json(markerBody, "Marker"), ...errors },
    }),
    async (c) => {
      const { id } = c.req.valid("param");
      const marker = await workspaceStub(c).markers.getMarker(id);
      if (!marker) throw new Exception(`No marker ${id}.`, 404, { id });
      return c.json({ marker }, 200);
    },
  );

  app.openapi(
    createRoute({
      operationId: "markers.previous",
      method: "get",
      path: "/api/v1/markers/{workspaceId}/{id}/previous",
      middleware: [authorize([PermissionScopes.MARKERS_READ])],
      tags: ["Markers"],
      summary: "Get the marker before this one for the same service and environment",
      description:
        "The latest marker that started before this one with the same `service` (a marker with no service matches others with none) and, unless `environment=any`, the same `environment`. `marker` is null when there is none. The console compares a deploy with it (commit range, release, time since).",
      security: [{ apiKey: [] }],
      request: { params: idParam, query: zPreviousMarkerQuery },
      responses: { 200: json(z.object({ marker: zMarker.nullable() }), "The previous marker, or null"), ...errors },
    }),
    async (c) => {
      const { id } = c.req.valid("param");
      const stub = workspaceStub(c);
      const marker = await stub.markers.getMarker(id);
      if (!marker) throw new Exception(`No marker ${id}.`, 404, { id });
      const anyEnvironment = c.req.valid("query").environment === "any";
      const candidates = await stub.markers.listMarkers({
        from: 0,
        to: marker.startTime,
        service: marker.service ?? undefined,
        environment: anyEnvironment ? undefined : (marker.environment ?? undefined),
        limit: MAX_MARKER_LIMIT,
      });
      return c.json({ marker: pickPreviousMarker(marker, candidates, anyEnvironment) }, 200);
    },
  );

  app.openapi(
    createRoute({
      operationId: "markers.create",
      method: "post",
      path: "/api/v1/markers/{workspaceId}",
      middleware: [authorize([PermissionScopes.MARKERS_WRITE])],
      tags: ["Markers"],
      summary: "Create a marker",
      description:
        "`startTime` defaults to now. Set `endTime` for a range (a maintenance window, an incident); leave it out for a point in time (a deploy). The release fields (`environment`, `release`, `repository`, `commit`, `ref`, `author`, `source`, `status`, `tags`) describe a deploy; `loglane markers create` fills them from the CI environment.",
      security: [{ apiKey: [] }],
      request: { params: workspaceParam, ...body(zCreateMarker) },
      responses: { 201: json(markerBody, "Marker"), ...errors },
    }),
    async (c) => {
      const marker = await workspaceStub(c).markers.createMarker({ ...c.req.valid("json"), createdBy: actorId(c) });
      void emitEvent(c, { type: "marker.created", resource: { type: "marker", id: marker.id }, data: { marker } });
      return c.json({ marker }, 201);
    },
  );

  app.openapi(
    createRoute({
      operationId: "markers.update",
      method: "patch",
      path: "/api/v1/markers/{workspaceId}/{id}",
      middleware: [authorize([PermissionScopes.MARKERS_WRITE])],
      tags: ["Markers"],
      summary: "Change a marker",
      description: "Send only the fields to change, plus `version`, the version the change is based on; a stale version gets a 409.",
      security: [{ apiKey: [] }],
      request: { params: idParam, ...body(zEditMarker) },
      responses: { 200: json(markerBody, "Marker"), ...errors, ...conflict },
    }),
    async (c) => {
      const marker = await workspaceStub(c).markers.updateMarker(c.req.valid("param").id, { ...c.req.valid("json"), editedBy: actorId(c) });
      void emitEvent(c, { type: "marker.updated", resource: { type: "marker", id: marker.id }, data: { marker } });
      return c.json({ marker }, 200);
    },
  );

  app.openapi(
    createRoute({
      operationId: "markers.delete",
      method: "delete",
      path: "/api/v1/markers/{workspaceId}/{id}",
      middleware: [authorize([PermissionScopes.MARKERS_DELETE])],
      tags: ["Markers"],
      summary: "Delete a marker",
      security: [{ apiKey: [] }],
      request: { params: idParam },
      responses: { 204: { description: "Deleted" }, ...errors },
    }),
    async (c) => {
      const { id } = c.req.valid("param");
      const stub = workspaceStub(c);
      const marker = await stub.markers.getMarker(id);
      await stub.markers.deleteMarker(id, actorId(c));
      if (marker) void emitEvent(c, { type: "marker.deleted", resource: { type: "marker", id }, data: { marker } });
      return c.body(null, 204);
    },
  );
}
