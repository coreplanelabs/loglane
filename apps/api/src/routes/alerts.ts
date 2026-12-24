import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import { Exception } from "@loglane/core";
import { alertScheduleProblem, minIntervalFor } from "@loglane/core/alert-schedule";
import type { AlertRuleState } from "@loglane/durable-alerts/operations/alert";
import {
  type AlertDestination,
  type AlertIncident,
  type AlertRule,
  type AlertRuleDefinition,
  type HeartbeatMonitor,
  INCIDENT_SOURCES,
  INCIDENT_STATUSES,
} from "@loglane/durable-workspaces/operations/alerts";
import {
  type RULE_STATUSES,
  zAlertPreview,
  zAlertRule,
  zCreateAlertRule,
  zCreateDestination,
  zCreateHeartbeat,
  zDestination,
  zDestinationTestResult,
  zEditAlertRule,
  zEditDestination,
  zEditHeartbeat,
  zHeartbeat,
  zIncident,
  zIncidentEvent,
  zPreviewAlertRule,
} from "@loglane/durable-workspaces/zod/alerts";
import { PermissionScopes } from "@loglane/store/permissions";
import type { Context } from "hono";
import { emailFrom } from "../alerts/delivery";
import { configureHeartbeat, configureRule, heartbeatWithState, quietAfterManualResolve, removeAlert, ruleWithState } from "../alerts/objects";
import { type AlertDeps, defaultDeps, linksFor, previewRule, type WorkspaceStub } from "../alerts/scheduler";
import type { Bindings } from "../bindings";
import { registerEndpointRoutes } from "./endpoints";
import { changedFields, emitEvent, emitEvents, type EventInput } from "../events";
import { actorId, workspaceStub } from "../workspace";
import { body, errors, json, ok, workspaceAnd, workspaceParam } from "./openapi";
import type { RouteAuth, RouteEnv } from "./types";

// Alerts: threshold rules over explorer queries, the incidents they open, where notifications go, and
// heartbeat monitors, per workspace: /api/v1/alerts/{workspaceId}/…. UI sessions and API keys can read and
// change them, within their scopes (alerts:read, alerts:write, alerts:delete).

// A rule that checks too often for its window, or leaves gaps between checks, is refused (see alert-schedule).
function checkSchedule(schedule: Parameters<typeof alertScheduleProblem>[0]) {
  const problem = alertScheduleProblem(schedule);
  if (problem) throw new Exception(problem, 400, { code: "invalid_schedule" });
}

// A rule compares one number with its threshold; a heatmap is a distribution, not a number.
function checkAlertable(query: { calculations?: Array<{ operator: string }> } | undefined) {
  if (query?.calculations?.[0]?.operator === "heatmap") {
    throw new Exception("A heatmap has no single value to alert on: alert on a percentile of the same key instead.", 400, { code: "invalid_query" });
  }
}

export const conflict = { 409: { description: "Changed since it was read (`code: version_conflict`)" } } as const;
const idParam = workspaceAnd({ id: z.string().min(1).max(128) });
const security = [{ apiKey: [] }];

// Tests can swap the query engine and delivery.
let depsOverride: ((env: Bindings) => AlertDeps) | null = null;
export function setAlertDepsForTests(factory: ((env: Bindings) => AlertDeps) | null) {
  depsOverride = factory;
}
// A heartbeat in an event, without its ping token: anyone holding it can ping the heartbeat.
function withoutToken<T extends { token?: string }>(monitor: T): Omit<T, "token"> {
  const { token: _token, ...rest } = monitor;
  return rest;
}

// Deleting a rule or heartbeat, or disabling a rule, resolves its open incidents.
export function removedIncidents(open: AlertIncident[]): EventInput[] {
  const now = Date.now();
  return open.map((incident) => ({
    type: "incident.resolved",
    resource: { type: "incident", id: incident.id },
    data: { incident: { ...incident, status: "resolved", resolvedAt: now }, how: "removed" },
  }));
}

// A preview (of a draft rule) or a manual evaluation (of a saved one), and its event, emitted when it fails too.
async function timedPreview<T extends { groups: { status: string }[] }>(c: Context<RouteEnv>, rule: AlertRuleDefinition | null, run: () => Promise<T>): Promise<T> {
  const started = Date.now();
  const emitFor = (ok: boolean, groups: { status: string }[], error: string | null) => {
    const breaching = groups.filter((group) => group.status === "breached").length;
    const durationMs = Date.now() - started;
    if (rule)
      void emitEvent(c, {
        type: "alert_rule.evaluated",
        resource: { type: "alert_rule", id: rule.id },
        data: { ruleName: rule.name, manual: true, ok, groups: groups.length, breaching, opened: 0, resolved: 0, durationMs, error },
      });
    else
      void emitEvent(c, {
        type: "alert_rule.previewed",
        resource: { type: "alert_rule", id: "draft" },
        data: { rule: null, groups: groups.length, breaching, durationMs, ok, error },
      });
  };
  try {
    const result = await run();
    emitFor(true, result.groups, null);
    return result;
  } catch (error) {
    emitFor(false, [], String((error as Error)?.message ?? error).slice(0, 500));
    throw error;
  }
}

export const depsFor = (c: Context<RouteEnv>) => (depsOverride ? depsOverride(c.env) : defaultDeps(c.env, c.get("workspace").id));

// ---------- shaping ----------

function groupBy<T>(items: T[], keyOf: (item: T) => string): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const item of items) map.set(keyOf(item), [...(map.get(keyOf(item)) ?? []), item]);
  return map;
}

type RuleStatus = (typeof RULE_STATUSES)[number];

export function ruleStatus(rule: AlertRule, states: AlertRuleState[], openIncidents: number): RuleStatus {
  if (!rule.enabled) return "disabled";
  if (openIncidents > 0) return "firing";
  if (rule.lastError) return "error";
  if (rule.lastEvaluatedAt === null) return "pending";
  const recent = states.filter((state) => state.lastEvaluatedAt === rule.lastEvaluatedAt);
  if (recent.length === 0 || recent.every((state) => state.lastStatus === "skipped" || (state.lastValue === null && state.lastStatus !== "breached"))) return "no_data";
  return "ok";
}

function toApiRule(rule: AlertRule, states: AlertRuleState[], openIncidents: number): z.infer<typeof zAlertRule> {
  return {
    ...rule,
    query: rule.query as unknown as Record<string, unknown>,
    status: ruleStatus(rule, states, openIncidents),
    openIncidents,
    groups: states.map((state) => ({
      groupKey: state.groupKey,
      groupLabel: state.groupLabel,
      lastStatus: state.lastStatus,
      lastValue: state.lastValue,
      consecutiveBreaches: state.consecutiveBreaches,
      consecutiveHealthy: state.consecutiveHealthy,
      lastEvaluatedAt: state.lastEvaluatedAt,
    })),
  };
}

// The rule's definition from the workspace, its status from its own object.
async function shapeRule(c: Context<RouteEnv>, stub: WorkspaceStub, definition: AlertRuleDefinition, configured?: { rule: AlertRule; states: AlertRuleState[] }) {
  const [withState, open] = await Promise.all([
    configured ?? ruleWithState(c.env, c.get("workspace").id, definition),
    stub.alerts.listIncidents({ status: "open", sourceId: definition.id, limit: 500 }),
  ]);
  return toApiRule(withState.rule, withState.states, open.length);
}

// The ping URL: events.<domain>/hb/<token> on a custom domain; locally the ingest worker's /hb/<token>.
export function heartbeatPingBase(env: Pick<Bindings, "INGEST_URL" | "LOGLANE_DOMAIN">): string {
  if (env.INGEST_URL) return `${env.INGEST_URL.replace(/\/+$/, "").replace(/\/events$/, "")}/hb`;
  return `https://events.${env.LOGLANE_DOMAIN}/hb`;
}

const toApiHeartbeat = (env: Bindings, monitor: HeartbeatMonitor): z.infer<typeof zHeartbeat> => ({ ...monitor, pingUrl: `${heartbeatPingBase(env)}/${monitor.token}` });

const emailCapability = (env: Bindings) =>
  env.EMAIL
    ? { available: true, from: emailFrom(env), reason: null }
    : { available: false, from: null, reason: "Email needs a send_email binding named EMAIL on the api worker, and a sender domain onboarded to Cloudflare Email Service." };

export function registerAlertsRoutes(app: OpenAPIHono<RouteEnv>, { authorize }: RouteAuth) {
  const canRead = [authorize([PermissionScopes.ALERTS_READ])];
  const canWrite = [authorize([PermissionScopes.ALERTS_WRITE])];
  const canDelete = [authorize([PermissionScopes.ALERTS_DELETE])];

  registerEndpointRoutes(app, { authorize });

  // ---------- rules ----------

  app.openapi(
    createRoute({
      operationId: "alerts.rules.list",
      method: "get",
      path: "/api/v1/alerts/{workspaceId}/rules",
      middleware: canRead,
      tags: ["Alerts"],
      summary: "List alert rules with their current status",
      security,
      request: { params: workspaceParam },
      responses: { 200: json(z.object({ rules: z.array(zAlertRule) }), "Rules"), ...errors },
    }),
    async (c) => {
      const { alerts } = workspaceStub(c);
      const [definitions, open] = await Promise.all([alerts.listRules(), alerts.listIncidents({ status: "open", limit: 500 })]);
      // Each rule's status is in its own object: asked in parallel.
      const rules = await Promise.all(definitions.map((rule) => ruleWithState(c.env, c.get("workspace").id, rule)));
      const openByRule = groupBy(open, (incident) => incident.sourceId);
      return c.json({ rules: rules.map(({ rule, states }) => toApiRule(rule, states, openByRule.get(rule.id)?.length ?? 0)) }, 200);
    },
  );

  app.openapi(
    createRoute({
      operationId: "alerts.rules.get",
      method: "get",
      path: "/api/v1/alerts/{workspaceId}/rules/{id}",
      middleware: canRead,
      tags: ["Alerts"],
      summary: "Get an alert rule",
      security,
      request: { params: idParam },
      responses: { 200: json(zAlertRule, "Rule"), ...errors },
    }),
    async (c) => {
      const { id } = c.req.valid("param");
      const rule = await workspaceStub(c).alerts.getRule(id);
      if (!rule) throw new Exception(`No alert rule ${id}.`, 404);
      return c.json(await shapeRule(c, workspaceStub(c), rule), 200);
    },
  );

  app.openapi(
    createRoute({
      operationId: "alerts.rules.create",
      method: "post",
      path: "/api/v1/alerts/{workspaceId}/rules",
      middleware: canWrite,
      tags: ["Alerts"],
      summary: "Create an alert rule",
      security,
      request: { params: workspaceParam, ...body(zCreateAlertRule) },
      responses: { 201: json(zAlertRule, "Rule"), ...errors },
    }),
    async (c) => {
      // Without an interval, the shortest the window allows.
      const body = c.req.valid("json");
      const input = { ...body, evaluationIntervalMinutes: body.evaluationIntervalMinutes ?? minIntervalFor(body.windowMinutes) };
      checkSchedule({ windowMinutes: input.windowMinutes, evaluationIntervalMinutes: input.evaluationIntervalMinutes, renotifyMinutes: input.renotifyMinutes ?? 60 });
      checkAlertable(input.query);
      const stub = workspaceStub(c);
      const rule = await stub.alerts.createRule({ ...input, createdBy: actorId(c) });
      // Its object takes a copy and starts its schedule.
      const shaped = await shapeRule(c, stub, rule, await configureRule(c.env, c.get("workspace").id, rule));
      void emitEvent(c, { type: "alert_rule.created", resource: { type: "alert_rule", id: rule.id }, data: { rule } });
      return c.json(shaped, 201);
    },
  );

  app.openapi(
    createRoute({
      operationId: "alerts.rules.update",
      method: "patch",
      path: "/api/v1/alerts/{workspaceId}/rules/{id}",
      middleware: canWrite,
      tags: ["Alerts"],
      summary: "Change an alert rule",
      description: "`version` is the version the change is based on; a stale version gets a 409. A changed query starts every series' counters over.",
      security,
      request: { params: idParam, ...body(zEditAlertRule) },
      responses: { 200: json(zAlertRule, "Rule"), ...errors, ...conflict },
    }),
    async (c) => {
      const { id } = c.req.valid("param");
      const input = c.req.valid("json");
      checkAlertable(input.query);
      const current = await workspaceStub(c).alerts.getRule(id);
      if (!current) throw new Exception(`No alert rule ${id}.`, 404);
      // The schedule is checked as it will be after the change: the fields sent over the rule's own.
      if (input.windowMinutes !== undefined || input.evaluationIntervalMinutes !== undefined || input.renotifyMinutes !== undefined) {
        checkSchedule({
          windowMinutes: input.windowMinutes ?? current.windowMinutes,
          evaluationIntervalMinutes: input.evaluationIntervalMinutes ?? current.evaluationIntervalMinutes,
          renotifyMinutes: input.renotifyMinutes ?? current.renotifyMinutes,
        });
      }
      // Disabling a rule resolves its open incidents, as deleting it does.
      const open = input.enabled === false ? await workspaceStub(c).alerts.listOpenIncidentsFor(id) : [];
      const rule = await workspaceStub(c).alerts.updateRule(id, { ...input, editedBy: actorId(c) });
      const shaped = await shapeRule(c, workspaceStub(c), rule, await configureRule(c.env, c.get("workspace").id, rule));
      void emitEvents(c, [{ type: "alert_rule.updated", resource: { type: "alert_rule", id }, data: { rule, changes: changedFields(current, rule) } }, ...removedIncidents(open)]);
      return c.json(shaped, 200);
    },
  );

  app.openapi(
    createRoute({
      operationId: "alerts.rules.delete",
      method: "delete",
      path: "/api/v1/alerts/{workspaceId}/rules/{id}",
      middleware: canDelete,
      tags: ["Alerts"],
      summary: "Delete an alert rule",
      description: "Its open incidents are resolved; past incidents are kept.",
      security,
      request: { params: idParam },
      responses: { 200: ok, ...errors },
    }),
    async (c) => {
      const { id } = c.req.valid("param");
      const { alerts } = workspaceStub(c);
      const [rule, open] = await Promise.all([alerts.getRule(id), alerts.listOpenIncidentsFor(id)]);
      await alerts.deleteRule(id, actorId(c));
      await removeAlert(c.env, c.get("workspace").id, id);
      if (rule) void emitEvents(c, [{ type: "alert_rule.deleted", resource: { type: "alert_rule", id }, data: { rule } }, ...removedIncidents(open)]);
      return c.json({ ok: true as const }, 200);
    },
  );

  app.openapi(
    createRoute({
      operationId: "alerts.rules.preview",
      method: "post",
      path: "/api/v1/alerts/{workspaceId}/rules/preview",
      middleware: canWrite,
      tags: ["Alerts"],
      summary: "Run a rule's query now and compare each group's value with the threshold",
      description: "Changes nothing: no state, no incidents, no notifications.",
      security,
      request: { params: workspaceParam, ...body(zPreviewAlertRule) },
      responses: { 200: json(zAlertPreview, "Values per group"), ...errors },
    }),
    async (c) => {
      const preview = await timedPreview(c, null, () => previewRule(depsFor(c), c.req.valid("json"), Date.now()));
      return c.json(preview, 200);
    },
  );

  app.openapi(
    createRoute({
      operationId: "alerts.rules.evaluate",
      method: "post",
      path: "/api/v1/alerts/{workspaceId}/rules/{id}/evaluate",
      middleware: canWrite,
      tags: ["Alerts"],
      summary: "Preview a saved rule now",
      description: "Runs the saved rule's query and returns the values per group without changing its state.",
      security,
      request: { params: idParam },
      responses: { 200: json(zAlertPreview, "Values per group"), ...errors },
    }),
    async (c) => {
      const { id } = c.req.valid("param");
      const rule = await workspaceStub(c).alerts.getRule(id);
      if (!rule) throw new Exception(`No alert rule ${id}.`, 404);
      return c.json(await timedPreview(c, rule, () => previewRule(depsFor(c), rule, Date.now())), 200);
    },
  );

  // ---------- incidents ----------

  const toApiIncident = (incident: AlertIncident) => incident;

  app.openapi(
    createRoute({
      operationId: "alerts.incidents.list",
      method: "get",
      path: "/api/v1/alerts/{workspaceId}/incidents",
      middleware: canRead,
      tags: ["Alerts"],
      summary: "List incidents, open first, then newest",
      security,
      request: {
        params: workspaceParam,
        query: z.object({
          status: z.enum(INCIDENT_STATUSES).optional(),
          sourceKind: z.enum(INCIDENT_SOURCES).optional().openapi({ description: "Only incidents a rule opened, a heartbeat opened or an endpoint opened." }),
          sourceId: z.string().max(128).optional().openapi({ description: "A rule, heartbeat or endpoint id." }),
          limit: z.coerce.number().int().min(1).max(500).optional(),
        }),
      },
      responses: { 200: json(z.object({ incidents: z.array(zIncident) }), "Incidents"), ...errors },
    }),
    async (c) => c.json({ incidents: (await workspaceStub(c).alerts.listIncidents(c.req.valid("query"))).map(toApiIncident) }, 200),
  );

  app.openapi(
    createRoute({
      operationId: "alerts.incidents.get",
      method: "get",
      path: "/api/v1/alerts/{workspaceId}/incidents/{id}",
      middleware: canRead,
      tags: ["Alerts"],
      summary: "Get an incident and its timeline",
      security,
      request: { params: idParam },
      responses: { 200: json(z.object({ incident: zIncident, events: z.array(zIncidentEvent) }), "Incident"), ...errors },
    }),
    async (c) => {
      const { id } = c.req.valid("param");
      const { alerts } = workspaceStub(c);
      const incident = await alerts.getIncident(id);
      if (!incident) throw new Exception(`No incident ${id}.`, 404);
      return c.json({ incident, events: await alerts.listIncidentEvents(id) }, 200);
    },
  );

  app.openapi(
    createRoute({
      operationId: "alerts.incidents.acknowledge",
      method: "post",
      path: "/api/v1/alerts/{workspaceId}/incidents/{id}/acknowledge",
      middleware: canWrite,
      tags: ["Alerts"],
      summary: "Acknowledge an open incident",
      description: "Stops reminders. It still resolves, and notifies, on its own.",
      security,
      request: { params: idParam },
      responses: { 200: json(zIncident, "Incident"), ...errors, 409: { description: "Already resolved (`code: not_open`)" } },
    }),
    async (c) => {
      const incident = await workspaceStub(c).alerts.acknowledgeIncident(c.req.valid("param").id, actorId(c));
      void emitEvent(c, { type: "incident.acknowledged", resource: { type: "incident", id: incident.id }, data: { incident } });
      return c.json(incident, 200);
    },
  );

  app.openapi(
    createRoute({
      operationId: "alerts.incidents.resolve",
      method: "post",
      path: "/api/v1/alerts/{workspaceId}/incidents/{id}/resolve",
      middleware: canWrite,
      tags: ["Alerts"],
      summary: "Resolve an incident by hand",
      description: "If it is still breaching, it stays quiet until it is healthy once (24 hours at most) before it can open again.",
      security,
      request: { params: idParam },
      responses: { 200: json(zIncident, "Incident"), ...errors },
    }),
    async (c) => {
      const incident = await workspaceStub(c).alerts.resolveIncidentByHand(c.req.valid("param").id, actorId(c));
      await quietAfterManualResolve(c.env, c.get("workspace").id, incident, Date.now());
      void emitEvent(c, { type: "incident.resolved", resource: { type: "incident", id: incident.id }, data: { incident, how: "manual" } });
      return c.json(incident, 200);
    },
  );

  // ---------- destinations ----------

  const capability = z.object({ available: z.boolean(), from: z.string().nullable(), reason: z.string().nullable() });

  app.openapi(
    createRoute({
      operationId: "alerts.destinations.list",
      method: "get",
      path: "/api/v1/alerts/{workspaceId}/destinations",
      middleware: canRead,
      tags: ["Alerts"],
      summary: "List notification destinations",
      description: "Secrets are never returned. `email` says whether email can be sent from this deployment.",
      security,
      request: { params: workspaceParam },
      responses: { 200: json(z.object({ destinations: z.array(zDestination), email: capability }), "Destinations"), ...errors },
    }),
    async (c) => c.json({ destinations: await workspaceStub(c).alerts.listDestinations(), email: emailCapability(c.env) }, 200),
  );

  app.openapi(
    createRoute({
      operationId: "alerts.destinations.get",
      method: "get",
      path: "/api/v1/alerts/{workspaceId}/destinations/{id}",
      middleware: canRead,
      tags: ["Alerts"],
      summary: "Get a notification destination",
      security,
      request: { params: idParam },
      responses: { 200: json(zDestination, "Destination"), ...errors },
    }),
    async (c) => {
      const { id } = c.req.valid("param");
      const destination = await workspaceStub(c).alerts.getDestination(id);
      if (!destination) throw new Exception(`No destination ${id}.`, 404);
      return c.json(destination, 200);
    },
  );

  app.openapi(
    createRoute({
      operationId: "alerts.destinations.create",
      method: "post",
      path: "/api/v1/alerts/{workspaceId}/destinations",
      middleware: canWrite,
      tags: ["Alerts"],
      summary: "Create a notification destination",
      description: "A webhook gets a signing secret, returned here once: keep it to verify `x-loglane-signature`.",
      security,
      request: { params: workspaceParam, ...body(zCreateDestination) },
      responses: { 201: json(z.object({ destination: zDestination, signingSecret: z.string().nullable() }), "Destination"), ...errors },
    }),
    async (c) => {
      const input = c.req.valid("json");
      if (input.type === "email" && !c.env.EMAIL) throw new Exception(emailCapability(c.env).reason as string, 400, { code: "email_unavailable" });
      // The signing secret is shown once, in the response, and never in the event.
      const created = await workspaceStub(c).alerts.createDestination({ ...input, createdBy: actorId(c) });
      void emitEvent(c, { type: "destination.created", resource: { type: "destination", id: created.destination.id }, data: { destination: created.destination } });
      return c.json(created, 201);
    },
  );

  app.openapi(
    createRoute({
      operationId: "alerts.destinations.update",
      method: "patch",
      path: "/api/v1/alerts/{workspaceId}/destinations/{id}",
      middleware: canWrite,
      tags: ["Alerts"],
      summary: "Change a notification destination",
      description: "Leave `url` out to keep the current one. A webhook keeps its signing secret.",
      security,
      request: { params: idParam, ...body(zEditDestination) },
      responses: { 200: json(zDestination, "Destination"), ...errors, ...conflict },
    }),
    async (c) => {
      const { id } = c.req.valid("param");
      const { alerts } = workspaceStub(c);
      const before = await alerts.getDestination(id);
      const destination = await alerts.updateDestination(id, { ...c.req.valid("json"), editedBy: actorId(c) });
      // A changed URL or signing secret shows as a change of `secret`, never its value.
      const input = c.req.valid("json") as Record<string, unknown>;
      const changes = before ? changedFields(before, destination) : [];
      if (["url", "signingSecret", "secret"].some((key) => key in input) && !changes.includes("secret")) changes.push("secret");
      void emitEvent(c, { type: "destination.updated", resource: { type: "destination", id }, data: { destination, changes: changes.sort() } });
      return c.json(destination, 200);
    },
  );

  app.openapi(
    createRoute({
      operationId: "alerts.destinations.delete",
      method: "delete",
      path: "/api/v1/alerts/{workspaceId}/destinations/{id}",
      middleware: canDelete,
      tags: ["Alerts"],
      summary: "Delete a notification destination",
      description: "Rules, heartbeats and endpoints that used it stop notifying it.",
      security,
      request: { params: idParam },
      responses: { 200: ok, ...errors },
    }),
    async (c) => {
      const { id } = c.req.valid("param");
      const { alerts } = workspaceStub(c);
      const destination = await alerts.getDestination(id);
      await alerts.deleteDestination(id, actorId(c));
      if (destination) void emitEvent(c, { type: "destination.deleted", resource: { type: "destination", id }, data: { destination } });
      return c.json({ ok: true as const }, 200);
    },
  );

  app.openapi(
    createRoute({
      operationId: "alerts.destinations.test",
      method: "post",
      path: "/api/v1/alerts/{workspaceId}/destinations/{id}/test",
      middleware: canWrite,
      tags: ["Alerts"],
      summary: "Send a test notification",
      description: "Goes through the real delivery path, retries included, and returns the provider's status or error.",
      security,
      request: { params: idParam },
      responses: { 200: json(zDestinationTestResult, "Result"), ...errors },
    }),
    async (c) => {
      const { id } = c.req.valid("param");
      const { alerts } = workspaceStub(c);
      const destination: AlertDestination | null = await alerts.getDestination(id);
      if (!destination) throw new Exception(`No destination ${id}.`, 404);
      const now = Date.now();
      const workspace = c.get("workspace");
      const result = await depsFor(c).deliver(c.env, workspace.id, destination, {
        event: "test",
        deliveryId: `test:${destination.id}:${now}`,
        sentAt: now,
        incident: null,
        source: null,
        links: linksFor(c.env, workspace.slug, null, null),
      });
      await alerts.recordDelivery(destination.id, { at: now, error: result.error });
      void emitEvent(c, {
        type: result.ok ? "alert_notification.sent" : "alert_notification.failed",
        resource: { type: "destination", id: destination.id },
        data: {
          incidentId: null,
          destinationId: destination.id,
          destinationKind: destination.type,
          kind: "test",
          attempts: result.attempts,
          status: result.status,
          error: result.error,
        },
      });
      return c.json(result, 200);
    },
  );

  // ---------- heartbeats ----------

  app.openapi(
    createRoute({
      operationId: "alerts.heartbeats.list",
      method: "get",
      path: "/api/v1/alerts/{workspaceId}/heartbeats",
      middleware: canRead,
      tags: ["Alerts"],
      summary: "List heartbeat monitors",
      security,
      request: { params: workspaceParam },
      responses: { 200: json(z.object({ heartbeats: z.array(zHeartbeat) }), "Heartbeats"), ...errors },
    }),
    async (c) => {
      const definitions = await workspaceStub(c).alerts.listHeartbeats();
      const heartbeats = await Promise.all(definitions.map((monitor) => heartbeatWithState(c.env, c.get("workspace").id, monitor)));
      return c.json({ heartbeats: heartbeats.map((monitor) => toApiHeartbeat(c.env, monitor)) }, 200);
    },
  );

  app.openapi(
    createRoute({
      operationId: "alerts.heartbeats.get",
      method: "get",
      path: "/api/v1/alerts/{workspaceId}/heartbeats/{id}",
      middleware: canRead,
      tags: ["Alerts"],
      summary: "Get a heartbeat monitor",
      security,
      request: { params: idParam },
      responses: { 200: json(zHeartbeat, "Heartbeat"), ...errors },
    }),
    async (c) => {
      const { id } = c.req.valid("param");
      const monitor = await workspaceStub(c).alerts.getHeartbeat(id);
      if (!monitor) throw new Exception(`No heartbeat ${id}.`, 404);
      return c.json(toApiHeartbeat(c.env, await heartbeatWithState(c.env, c.get("workspace").id, monitor)), 200);
    },
  );

  app.openapi(
    createRoute({
      operationId: "alerts.heartbeats.create",
      method: "post",
      path: "/api/v1/alerts/{workspaceId}/heartbeats",
      middleware: canWrite,
      tags: ["Alerts"],
      summary: "Create a heartbeat monitor",
      description: "Ping `pingUrl` (GET or POST) at least every `intervalSeconds`; `<pingUrl>/fail` reports a failure.",
      security,
      request: { params: workspaceParam, ...body(zCreateHeartbeat) },
      responses: { 201: json(zHeartbeat, "Heartbeat"), ...errors },
    }),
    async (c) => {
      const monitor = await workspaceStub(c).alerts.createHeartbeat({ ...c.req.valid("json"), createdBy: actorId(c) });
      // Its object takes a copy, takes its pings and waits for its deadline.
      const configured = await configureHeartbeat(c.env, c.get("workspace").id, monitor);
      void emitEvent(c, { type: "heartbeat.created", resource: { type: "heartbeat", id: monitor.id }, data: { heartbeat: withoutToken(configured) } });
      return c.json(toApiHeartbeat(c.env, configured), 201);
    },
  );

  app.openapi(
    createRoute({
      operationId: "alerts.heartbeats.update",
      method: "patch",
      path: "/api/v1/alerts/{workspaceId}/heartbeats/{id}",
      middleware: canWrite,
      tags: ["Alerts"],
      summary: "Change a heartbeat monitor",
      security,
      request: { params: idParam, ...body(zEditHeartbeat) },
      responses: { 200: json(zHeartbeat, "Heartbeat"), ...errors, ...conflict },
    }),
    async (c) => {
      const { id } = c.req.valid("param");
      const { alerts } = workspaceStub(c);
      const before = await alerts.getHeartbeat(id);
      const monitor = await alerts.updateHeartbeat(id, { ...c.req.valid("json"), editedBy: actorId(c) });
      const configured = await configureHeartbeat(c.env, c.get("workspace").id, monitor);
      const changes = before ? changedFields(withoutToken(before), withoutToken(monitor)) : [];
      void emitEvent(c, { type: "heartbeat.updated", resource: { type: "heartbeat", id }, data: { heartbeat: withoutToken(configured), changes } });
      return c.json(toApiHeartbeat(c.env, configured), 200);
    },
  );

  app.openapi(
    createRoute({
      operationId: "alerts.heartbeats.delete",
      method: "delete",
      path: "/api/v1/alerts/{workspaceId}/heartbeats/{id}",
      middleware: canDelete,
      tags: ["Alerts"],
      summary: "Delete a heartbeat monitor",
      security,
      request: { params: idParam },
      responses: { 200: ok, ...errors },
    }),
    async (c) => {
      const { id } = c.req.valid("param");
      const { alerts } = workspaceStub(c);
      const [monitor, open] = await Promise.all([alerts.getHeartbeat(id), alerts.listOpenIncidentsFor(id)]);
      await alerts.deleteHeartbeat(id, actorId(c));
      await removeAlert(c.env, c.get("workspace").id, id);
      if (monitor) void emitEvents(c, [{ type: "heartbeat.deleted", resource: { type: "heartbeat", id }, data: { heartbeat: withoutToken(monitor) } }, ...removedIncidents(open)]);
      return c.json({ ok: true as const }, 200);
    },
  );
}
