import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import { PermissionScopes } from "@loglane/store/permissions";
import { emitEvents, type EventInput } from "../events";
import { body, errors, json, workspaceParam } from "./openapi";
import type { RouteAuth, RouteEnv } from "./types";

// Events only a client can see, reported by the client: the app's page views and the CLI's commands. Everything
// else is emitted by the api itself as it acts. A report names no person or secret: page paths are route
// patterns (/:workspace/dashboards/:id), and a command's flags are names without values.
const MAX_EVENTS = 20;

const zPageViewed = z.object({
  type: z.literal("page.viewed"),
  path: z.string().max(512),
  route: z.string().max(512).nullable().optional(),
  referrer: z.string().max(512).nullable().optional(),
  title: z.string().max(256).nullable().optional(),
});

const zCliCommand = z.object({
  type: z.literal("cli.command_received"),
  command: z.string().min(1).max(128),
  flags: z.array(z.string().max(64)).max(50).default([]),
  version: z.string().max(64).nullable().optional(),
  ok: z.boolean().nullable().optional(),
  durationMs: z.number().int().min(0).max(86_400_000).nullable().optional(),
});

const zClientEvents = z.object({
  events: z
    .array(z.discriminatedUnion("type", [zPageViewed, zCliCommand]))
    .min(1)
    .max(MAX_EVENTS),
});
type ClientEvent = z.infer<typeof zClientEvents>["events"][number];

// Query strings and fragments can carry anything (a search, a token): only the path is kept.
function pathOnly(path: string): string {
  return path.split(/[?#]/)[0] ?? "";
}

function toInput(event: ClientEvent, workspaceId: string): EventInput & { workspaceId: string } {
  if (event.type === "page.viewed") {
    const route = event.route ? pathOnly(event.route) : null;
    return {
      type: "page.viewed",
      workspaceId,
      resource: { type: "page", id: route ?? pathOnly(event.path) },
      data: { path: pathOnly(event.path), route, referrer: event.referrer ? pathOnly(event.referrer) : null, title: event.title ?? null },
    };
  }
  return {
    type: "cli.command_received",
    workspaceId,
    resource: { type: "cli_command", id: event.command },
    data: {
      command: event.command,
      flags: event.flags.map((flag) => flag.split("=")[0] ?? flag),
      version: event.version ?? null,
      ok: event.ok ?? null,
      durationMs: event.durationMs ?? null,
    },
  };
}

export function registerEventRoutes(app: OpenAPIHono<RouteEnv>, { authorize }: RouteAuth) {
  app.openapi(
    createRoute({
      operationId: "events.report",
      method: "post",
      path: "/api/v1/events/{workspaceId}",
      middleware: [authorize([PermissionScopes.WORKSPACES_READ])],
      tags: ["Events"],
      summary: "Report what the client did in a workspace",
      description: `For Loglane's own clients: page views from the app and commands from the CLI, up to ${MAX_EVENTS} at a time. They join the workspace's audit trail (the loglane-audit dataset).`,
      security: [{ apiKey: [] }],
      request: { params: workspaceParam, ...body(zClientEvents) },
      responses: { 202: json(z.object({ accepted: z.number() }), "Accepted"), ...errors },
    }),
    async (c) => {
      const { events } = c.req.valid("json");
      const workspaceId = c.req.valid("param").workspaceId;
      await emitEvents(
        c,
        events.map((event) => toInput(event, workspaceId)),
      );
      return c.json({ accepted: events.length }, 202);
    },
  );

  // The same outside any workspace: the workspace picker, account pages, `loglane login`.
  app.openapi(
    createRoute({
      operationId: "events.reportAccount",
      method: "post",
      path: "/api/v1/events",
      tags: ["Events"],
      summary: "Report what the client did outside a workspace",
      description: "As events.report, for pages and commands that belong to no workspace. They are not part of any workspace's audit trail.",
      security: [{ apiKey: [] }],
      request: body(zClientEvents),
      responses: { 202: json(z.object({ accepted: z.number() }), "Accepted"), ...errors },
    }),
    async (c) => {
      const { events } = c.req.valid("json");
      await emitEvents(
        c,
        events.map((event) => toInput(event, "")),
      );
      return c.json({ accepted: events.length }, 202);
    },
  );
}
