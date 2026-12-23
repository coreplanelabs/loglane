import { emitEvent } from "./events";
import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import { Exception } from "@loglane/core";
import type { Dashboard } from "@loglane/durable-workspaces/operations/dashboards";
import type { SavedQuery } from "@loglane/durable-workspaces/operations/saved-queries";
import { zCreateDashboard, zCreateSavedQuery, zDashboard, zEditDashboard, zEditSavedQuery, zSavedQuery } from "@loglane/durable-workspaces/zod";
import { PermissionScopes } from "@loglane/store/permissions";
import { body, errors, json, ok, workspaceAnd, workspaceParam } from "./routes/openapi";
import type { RouteAuth, RouteEnv } from "./routes/types";
import { actorId, workspaceStub } from "./workspace";

type Env = RouteEnv;

// Saved queries and dashboards: the "library" of a workspace. UI sessions and API keys can read and
// change it, within their scopes (saved_queries:*, dashboards:*).
const conflict = { 409: { description: "Changed since it was read (`code: version_conflict`), or the name is taken (`code: name_taken`)" } } as const;
const idParam = workspaceAnd({ id: z.string().min(1).max(128) });

// Stored queries are the explorer's typed model; the API describes them as open objects.
type ApiSavedQuery = z.infer<typeof zSavedQuery>;
type ApiDashboard = z.infer<typeof zDashboard>;
const toApi = (query: SavedQuery): ApiSavedQuery => ({ ...query, query: query.query as unknown as Record<string, unknown> });
const toApiDashboard = (dashboard: Dashboard): ApiDashboard => ({
  ...dashboard,
  widgets: dashboard.widgets.map((widget) => ({ ...widget, query: widget.query as unknown as Record<string, unknown> })),
});

export function registerLibraryRoutes(app: OpenAPIHono<Env>, { authorize }: RouteAuth) {
  // ---------- saved queries ----------

  app.openapi(
    createRoute({
      operationId: "queries.list",
      method: "get",
      path: "/api/v1/queries/{workspaceId}",
      middleware: [authorize([PermissionScopes.SAVED_QUERIES_READ])],
      tags: ["Saved queries"],
      summary: "List the workspace's saved queries, most recently changed first",
      security: [{ apiKey: [] }],
      request: { params: workspaceParam },
      responses: { 200: json(z.object({ queries: z.array(zSavedQuery) }), "Saved queries"), ...errors },
    }),
    async (c) => c.json({ queries: (await workspaceStub(c).savedQueries.listSavedQueries()).map(toApi) }, 200),
  );

  app.openapi(
    createRoute({
      operationId: "queries.get",
      method: "get",
      path: "/api/v1/queries/{workspaceId}/{id}",
      middleware: [authorize([PermissionScopes.SAVED_QUERIES_READ])],
      tags: ["Saved queries"],
      summary: "Get a saved query",
      security: [{ apiKey: [] }],
      request: { params: idParam },
      responses: { 200: json(zSavedQuery, "Saved query"), ...errors },
    }),
    async (c) => {
      const { id } = c.req.valid("param");
      const query = await workspaceStub(c).savedQueries.getSavedQuery(id);
      if (!query) throw new Exception(`No saved query ${id}.`, 404);
      return c.json(toApi(query), 200);
    },
  );

  app.openapi(
    createRoute({
      operationId: "queries.create",
      method: "post",
      path: "/api/v1/queries/{workspaceId}",
      middleware: [authorize([PermissionScopes.SAVED_QUERIES_WRITE])],
      tags: ["Saved queries"],
      summary: "Save a query",
      description: "Names are unique in the workspace, ignoring case; a taken name gets a 409.",
      security: [{ apiKey: [] }],
      request: { params: workspaceParam, ...body(zCreateSavedQuery) },
      responses: { 201: json(zSavedQuery, "Saved query"), ...errors, ...conflict },
    }),
    async (c) => {
      const saved = await workspaceStub(c).savedQueries.createSavedQuery({ ...c.req.valid("json"), createdBy: actorId(c) });
      void emitEvent(c, { type: "saved_query.created", resource: { type: "saved_query", id: saved.id }, data: { query: saved } });
      return c.json(toApi(saved), 201);
    },
  );

  app.openapi(
    createRoute({
      operationId: "queries.update",
      method: "patch",
      path: "/api/v1/queries/{workspaceId}/{id}",
      middleware: [authorize([PermissionScopes.SAVED_QUERIES_WRITE])],
      tags: ["Saved queries"],
      summary: "Change a saved query's name, description or query",
      description: "`version` is the version the change is based on; a stale version gets a 409.",
      security: [{ apiKey: [] }],
      request: { params: idParam, ...body(zEditSavedQuery) },
      responses: { 200: json(zSavedQuery, "Saved query"), ...errors, ...conflict },
    }),
    async (c) => {
      const saved = await workspaceStub(c).savedQueries.updateSavedQuery(c.req.valid("param").id, { ...c.req.valid("json"), editedBy: actorId(c) });
      void emitEvent(c, { type: "saved_query.updated", resource: { type: "saved_query", id: saved.id }, data: { query: saved } });
      return c.json(toApi(saved), 200);
    },
  );

  app.openapi(
    createRoute({
      operationId: "queries.delete",
      method: "delete",
      path: "/api/v1/queries/{workspaceId}/{id}",
      middleware: [authorize([PermissionScopes.SAVED_QUERIES_DELETE])],
      tags: ["Saved queries"],
      summary: "Delete a saved query",
      description: "Dashboards keep their own copies of queries, so they are not affected.",
      security: [{ apiKey: [] }],
      request: { params: idParam },
      responses: { 200: ok, ...errors },
    }),
    async (c) => {
      const { id } = c.req.valid("param");
      const stub = workspaceStub(c);
      const query = await stub.savedQueries.getSavedQuery(id);
      await stub.savedQueries.deleteSavedQuery(id, actorId(c));
      if (query) void emitEvent(c, { type: "saved_query.deleted", resource: { type: "saved_query", id }, data: { query } });
      return c.json({ ok: true as const }, 200);
    },
  );

  // ---------- dashboards ----------

  app.openapi(
    createRoute({
      operationId: "dashboards.list",
      method: "get",
      path: "/api/v1/dashboards/{workspaceId}",
      middleware: [authorize([PermissionScopes.DASHBOARDS_READ])],
      tags: ["Dashboards"],
      summary: "List the workspace's dashboards, most recently changed first",
      security: [{ apiKey: [] }],
      request: { params: workspaceParam },
      responses: { 200: json(z.object({ dashboards: z.array(zDashboard) }), "Dashboards"), ...errors },
    }),
    async (c) => c.json({ dashboards: (await workspaceStub(c).dashboards.listDashboards()).map(toApiDashboard) }, 200),
  );

  app.openapi(
    createRoute({
      operationId: "dashboards.get",
      method: "get",
      path: "/api/v1/dashboards/{workspaceId}/{id}",
      middleware: [authorize([PermissionScopes.DASHBOARDS_READ])],
      tags: ["Dashboards"],
      summary: "Get a dashboard and its widgets",
      security: [{ apiKey: [] }],
      request: { params: idParam },
      responses: { 200: json(zDashboard, "Dashboard"), ...errors },
    }),
    async (c) => {
      const { id } = c.req.valid("param");
      const dashboard = await workspaceStub(c).dashboards.getDashboard(id);
      if (!dashboard) throw new Exception(`No dashboard ${id}.`, 404);
      return c.json(toApiDashboard(dashboard), 200);
    },
  );

  app.openapi(
    createRoute({
      operationId: "dashboards.create",
      method: "post",
      path: "/api/v1/dashboards/{workspaceId}",
      middleware: [authorize([PermissionScopes.DASHBOARDS_WRITE])],
      tags: ["Dashboards"],
      summary: "Create a dashboard",
      security: [{ apiKey: [] }],
      request: { params: workspaceParam, ...body(zCreateDashboard) },
      responses: { 201: json(zDashboard, "Dashboard"), ...errors },
    }),
    async (c) => {
      const dashboard = await workspaceStub(c).dashboards.createDashboard({ ...c.req.valid("json"), createdBy: actorId(c) });
      void emitEvent(c, { type: "dashboard.created", resource: { type: "dashboard", id: dashboard.id }, data: { dashboard } });
      return c.json(toApiDashboard(dashboard), 201);
    },
  );

  app.openapi(
    createRoute({
      operationId: "dashboards.update",
      method: "patch",
      path: "/api/v1/dashboards/{workspaceId}/{id}",
      middleware: [authorize([PermissionScopes.DASHBOARDS_WRITE])],
      tags: ["Dashboards"],
      summary: "Change a dashboard's name, description, widgets or default range",
      description: "`version` is the version the change is based on; a stale version gets a 409. `widgets` replaces the whole list.",
      security: [{ apiKey: [] }],
      request: { params: idParam, ...body(zEditDashboard) },
      responses: { 200: json(zDashboard, "Dashboard"), ...errors, ...conflict },
    }),
    async (c) => {
      const dashboard = await workspaceStub(c).dashboards.updateDashboard(c.req.valid("param").id, { ...c.req.valid("json"), editedBy: actorId(c) });
      void emitEvent(c, { type: "dashboard.updated", resource: { type: "dashboard", id: dashboard.id }, data: { dashboard } });
      return c.json(toApiDashboard(dashboard), 200);
    },
  );

  app.openapi(
    createRoute({
      operationId: "dashboards.delete",
      method: "delete",
      path: "/api/v1/dashboards/{workspaceId}/{id}",
      middleware: [authorize([PermissionScopes.DASHBOARDS_DELETE])],
      tags: ["Dashboards"],
      summary: "Delete a dashboard (its saved queries stay)",
      description: "Its public links and embeds are revoked.",
      security: [{ apiKey: [] }],
      request: { params: idParam },
      responses: { 200: ok, ...errors },
    }),
    async (c) => {
      const { id } = c.req.valid("param");
      const stub = workspaceStub(c);
      const dashboard = await stub.dashboards.getDashboard(id);
      await stub.dashboards.deleteDashboard(id, actorId(c));
      if (dashboard) void emitEvent(c, { type: "dashboard.deleted", resource: { type: "dashboard", id }, data: { dashboard } });
      return c.json({ ok: true as const }, 200);
    },
  );
}
