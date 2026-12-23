import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import { Exception } from "@loglane/core";
import { zEditIssue, zIssue, zIssueListQuery } from "@loglane/durable-workspaces/zod/issues";
import { PermissionScopes } from "@loglane/store/permissions";
import { actorId, workspaceStub } from "../workspace";
import { changedFields, emitEvents, type EventInput } from "../events";
import type { Issue } from "@loglane/durable-workspaces/models/issues";
import { body, errors, json, workspaceAnd, workspaceParam } from "./openapi";
import type { RouteAuth, RouteEnv } from "./types";

// A workspace's error issues: errors grouped by fingerprint at ingest (packages/receptors/processor/issues.ts)
// and kept in the workspace's Durable Object. Each occurrence carries the issue id in the
// lake's issueId column ($metadata.issueId), so the explorer lists them.
const idParam = workspaceAnd({ id: z.string().min(1).max(128) });

export function registerIssuesRoutes(app: OpenAPIHono<RouteEnv>, { authorize }: RouteAuth) {
  app.openapi(
    createRoute({
      operationId: "issues.list",
      method: "get",
      path: "/api/v1/issues/{workspaceId}",
      middleware: [authorize([PermissionScopes.ISSUES_READ])],
      tags: ["Issues"],
      summary: "List the workspace's error issues",
      description: "Most recently seen first, or most frequent with `sort=count`. Pass `nextCursor` back as `cursor` for the next page.",
      security: [{ apiKey: [] }],
      request: { params: workspaceParam, query: zIssueListQuery },
      responses: { 200: json(z.object({ issues: z.array(zIssue), nextCursor: z.string().nullable() }), "Issues"), ...errors },
    }),
    async (c) => c.json(await workspaceStub(c).issues.listIssues(c.req.valid("query")), 200),
  );

  // Registered before /{id} so "services" is not read as an id.
  app.openapi(
    createRoute({
      operationId: "issues.services",
      method: "get",
      path: "/api/v1/issues/{workspaceId}/services",
      middleware: [authorize([PermissionScopes.ISSUES_READ])],
      tags: ["Issues"],
      summary: "List the services that have issues",
      security: [{ apiKey: [] }],
      request: { params: workspaceParam },
      responses: { 200: json(z.object({ services: z.array(z.string()) }), "Services"), ...errors },
    }),
    async (c) => c.json({ services: await workspaceStub(c).issues.listIssueServices() }, 200),
  );

  app.openapi(
    createRoute({
      operationId: "issues.get",
      method: "get",
      path: "/api/v1/issues/{workspaceId}/{id}",
      middleware: [authorize([PermissionScopes.ISSUES_READ])],
      tags: ["Issues"],
      summary: "Get an issue",
      security: [{ apiKey: [] }],
      request: { params: idParam },
      responses: { 200: json(zIssue, "Issue"), ...errors },
    }),
    async (c) => {
      const { id } = c.req.valid("param");
      const issue = await workspaceStub(c).issues.getIssue(id);
      if (!issue) throw new Exception(`No issue ${id}.`, 404);
      return c.json(issue, 200);
    },
  );

  app.openapi(
    createRoute({
      operationId: "issues.update",
      method: "patch",
      path: "/api/v1/issues/{workspaceId}/{id}",
      middleware: [authorize([PermissionScopes.ISSUES_WRITE])],
      tags: ["Issues"],
      summary: "Resolve, ignore or reopen an issue",
      description:
        "`version` is the version the change is based on; a stale version gets a 409 with `code: version_conflict`. A resolved issue reopens by itself when it occurs again.",
      security: [{ apiKey: [] }],
      request: { params: idParam, ...body(zEditIssue) },
      responses: { 200: json(zIssue, "Issue"), ...errors, 409: { description: "Changed since it was read (`code: version_conflict`)" } },
    }),
    async (c) => {
      const { id } = c.req.valid("param");
      const stub = workspaceStub(c);
      const before = await stub.issues.getIssue(id);
      const issue = await stub.issues.updateIssueStatus(id, { ...c.req.valid("json"), editedBy: actorId(c) });
      const changes = before ? changedFields(before, issue) : ["status"];
      void emitEvents(c, issueEvents(issue, before?.status ?? null, changes));
      return c.json(issue, 200);
    },
  );
}

// A status change is an issue.updated, and also says what happened to the issue: resolved, ignored (archived),
// or opened again by hand.
function issueEvents(issue: Issue, previousStatus: Issue["status"] | null, changes: string[]): EventInput[] {
  const resource = { type: "issue", id: issue.id } as const;
  const events: EventInput[] = [{ type: "issue.updated", resource, data: { issue, changes } }];
  if (previousStatus === issue.status) return events;
  if (issue.status === "resolved") events.push({ type: "issue.resolved", resource, data: { issue } });
  else if (issue.status === "ignored") events.push({ type: "issue.archived", resource, data: { issue } });
  else if (issue.status === "open" && previousStatus !== null) events.push({ type: "issue.reopened", resource, data: { issue, how: "manual" } });
  return events;
}
