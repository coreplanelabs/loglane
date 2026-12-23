import { afterEach, expect, test } from "bun:test";
import { getAlertStub } from "@loglane/durable-alerts/stub";
import { getWorkspaceStub } from "@loglane/durable-workspaces/stub";
import { PermissionScopes } from "@loglane/store/permissions";
import type { QueryResult } from "@loglane/telemetry/query";
import { app } from "../app";
import type { Bindings } from "../bindings";
import { sentEvents, testCtx, testEnv, testMember } from "../test-env";
import { heartbeatPingBase, setAlertDepsForTests } from "./alerts";

// A member of a fresh workspace; `send` takes paths relative to /api/v1/alerts/<their workspace>.
async function signedIn(extra: Partial<Bindings> = {}) {
  const env = testEnv(extra);
  const ada = await testMember(env, app);
  const base = `/api/v1/alerts/${ada.workspace.id}`;
  const call = (path: string, init: RequestInit = {}) => app.request(`https://logs.example.com${path}`, init, env, testCtx);
  const send = (path: string, method = "GET", body?: unknown) => ada.send(`${base}${path}`, method, body);
  const alerts = getWorkspaceStub(env, ada.workspace.id).alerts;
  return { env, ada, base, call, send, alerts };
}

afterEach(() => setAlertDepsForTests(null));

const query = { view: "calculations", calculations: [{ operator: "count" }], groupBys: [{ type: "string", value: "$metadata.service" }] };

test("rules: create, read with status, update with a version, delete", async () => {
  const { send } = await signedIn();
  const created = await send("/rules", "POST", { name: "Errors", query, comparator: "gt", threshold: 10, windowMinutes: 5 });
  expect(created.status).toBe(201);
  const rule = (await created.json()) as { id: string; status: string; version: number };
  expect(rule.status).toBe("pending");

  expect((await send("/rules", "POST", { name: "Bad", query: { view: "events" }, comparator: "gt", threshold: 1, windowMinutes: 5 })).status).toBe(400);
  expect((await send("/rules", "POST", { name: "Bad", query, comparator: "between", threshold: 1, windowMinutes: 5 })).status).toBe(400);

  const updated = await send(`/rules/${rule.id}`, "PATCH", { version: 1, enabled: false });
  const disabled = (await updated.json()) as { status: string; enabled: boolean; disabledAt: number | null };
  expect(disabled).toMatchObject({ status: "disabled", enabled: false, disabledAt: expect.any(Number) });
  const stale = await send(`/rules/${rule.id}`, "PATCH", { version: 1, threshold: 2 });
  expect(stale.status).toBe(409);
  expect(((await stale.json()) as { data: { code: string } }).data.code).toBe("version_conflict");

  const list = (await (await send("/rules", "GET")).json()) as { rules: unknown[] };
  expect(list.rules).toHaveLength(1);
  expect((await send(`/rules/${rule.id}`, "DELETE")).status).toBe(200);
  expect((await send(`/rules/${rule.id}`, "GET")).status).toBe(404);
});

test("the preview runs the query and compares with the threshold", async () => {
  const { send } = await signedIn();
  setAlertDepsForTests(() => ({
    query: async () =>
      ({
        calculations: [
          {
            alias: "count",
            calculation: "count",
            series: [],
            aggregates: [{ value: 12, count: 12, interval: 60, sampleInterval: 1, groups: [{ key: "$metadata.service", value: "api" }] }],
          },
        ],
      }) as unknown as QueryResult,
    deliver: async () => ({ ok: true, status: 200, error: null, attempts: 1 }),
  }));
  const res = await send("/rules/preview", "POST", { query, comparator: "gt", threshold: 10, windowMinutes: 5 });
  expect(res.status).toBe(200);
  expect(((await res.json()) as { groups: unknown[] }).groups).toEqual([{ groupKey: '["api"]', groupLabel: "api", value: 12, status: "breached", reason: "12 > 10" }]);
});

test("destinations never return secrets, except the signing secret once; email needs the binding", async () => {
  const { send } = await signedIn();
  const created = await send("/destinations", "POST", { type: "webhook", name: "Hook", url: "https://hooks.example.com/in?token=s3cret" });
  expect(created.status).toBe(201);
  const body = (await created.json()) as { destination: { id: string }; signingSecret: string };
  expect(body.signingSecret).toMatch(/^whsec_/);
  const listText = await (await send("/destinations", "GET")).text();
  expect(listText).not.toContain("s3cret");
  expect(listText).not.toContain(body.signingSecret);
  expect(JSON.parse(listText).email).toMatchObject({ available: false });

  const email = await send("/destinations", "POST", { type: "email", name: "Ops", to: ["ops@example.com"] });
  expect(email.status).toBe(400);
  expect(((await email.json()) as { data: { code: string } }).data.code).toBe("email_unavailable");

  setAlertDepsForTests(() => ({ query: async () => ({}) as QueryResult, deliver: async () => ({ ok: false, status: 404, error: "HTTP 404", attempts: 1 }) }));
  const tested = await send(`/destinations/${body.destination.id}/test`, "POST");
  expect(await tested.json()).toEqual({ ok: false, status: 404, error: "HTTP 404", attempts: 1 });
  const after = (await (await send(`/destinations/${body.destination.id}`, "GET")).json()) as { lastDeliveryError: string };
  expect(after.lastDeliveryError).toBe("HTTP 404");
});

test("email destinations are allowed with the binding", async () => {
  const { send } = await signedIn({ EMAIL: { send: async () => ({ messageId: "x" }) } as unknown as SendEmail });
  const list = (await (await send("/destinations", "GET")).json()) as { email: { available: boolean; from: string } };
  expect(list.email).toEqual({ available: true, from: "alerts@logs.example.com", reason: null } as never);
  expect((await send("/destinations", "POST", { type: "email", name: "Ops", to: ["ops@example.com"] })).status).toBe(201);
});

test("incidents: list open first, get with events, acknowledge, resolve", async () => {
  const { alerts, send } = await signedIn();
  const { incident } = await alerts.openIncident({ sourceKind: "rule", sourceId: "alr_x", title: "Errors", groupKey: "", severity: "critical", at: 1 });
  const list = (await (await send("/incidents?status=open", "GET")).json()) as { incidents: Array<{ id: string }> };
  expect(list.incidents.map((i) => i.id)).toEqual([incident.id]);
  expect((await send(`/incidents/${incident.id}/acknowledge`, "POST")).status).toBe(200);
  expect((await send(`/incidents/${incident.id}/resolve`, "POST")).status).toBe(200);
  const detail = (await (await send(`/incidents/${incident.id}`, "GET")).json()) as { incident: { status: string }; events: Array<{ kind: string }> };
  expect(detail.incident.status).toBe("resolved");
  expect(detail.events.map((e) => e.kind)).toEqual(["opened", "acknowledged", "resolved"]);
});

test("heartbeats carry their ping URL", async () => {
  const { send } = await signedIn();
  const created = await send("/heartbeats", "POST", { name: "Backup", intervalSeconds: 3600, graceSeconds: 300 });
  expect(created.status).toBe(201);
  const hb = (await created.json()) as { token: string; pingUrl: string; status: string };
  expect(hb.status).toBe("pending");
  expect(hb.pingUrl).toBe(`https://events.logs.example.com/hb/${hb.token}`);
  expect((await send("/heartbeats", "POST", { name: "Fast", intervalSeconds: 10 })).status).toBe(400);
  expect(heartbeatPingBase({ LOGLANE_DOMAIN: "x", INGEST_URL: "http://localhost:8788/" })).toBe("http://localhost:8788/hb");
  expect(heartbeatPingBase({ LOGLANE_DOMAIN: "x", INGEST_URL: "https://ingest.me.workers.dev/events" })).toBe("https://ingest.me.workers.dev/hb");
});

test("an API key can read and change its workspace's alerts, within its scopes", async () => {
  const { base, call, ada } = await signedIn();
  const full = (await (await ada.send(`/api/v1/api-keys/${ada.workspace.id}`, "POST", { name: "agent" })).json()) as { secret: string };
  const bearer = { authorization: `Bearer ${full.secret}`, "content-type": "application/json" };
  expect((await call(`${base}/incidents`, { headers: bearer })).status).toBe(200);
  expect((await call(`${base}/heartbeats`, { method: "POST", headers: bearer, body: JSON.stringify({ name: "x", intervalSeconds: 60 }) })).status).toBe(201);
  expect((await call(`${base}/rules`)).status).toBe(401);

  const readOnly = (await (await ada.send(`/api/v1/api-keys/${ada.workspace.id}`, "POST", { name: "ro", scopes: [PermissionScopes.ALERTS_READ] })).json()) as { secret: string };
  const ro = { authorization: `Bearer ${readOnly.secret}`, "content-type": "application/json" };
  expect((await call(`${base}/rules`, { headers: ro })).status).toBe(200);
  const refused = await call(`${base}/heartbeats`, { method: "POST", headers: ro, body: JSON.stringify({ name: "x", intervalSeconds: 60 }) });
  expect(refused.status).toBe(403);
  const hb = (await (await call(`${base}/heartbeats`, { method: "POST", headers: bearer, body: JSON.stringify({ name: "y", intervalSeconds: 60 }) })).json()) as { id: string };
  expect((await call(`${base}/heartbeats/${hb.id}`, { method: "DELETE", headers: ro })).status).toBe(403);
});

test("deleted rules, destinations and heartbeats disappear; a deleted rule's incidents still load", async () => {
  const { send } = await signedIn();
  const rule = (await (await send("/rules", "POST", { name: "Errors", query, comparator: "gt", threshold: 10, windowMinutes: 5 })).json()) as { id: string };
  const destination = (await (await send("/destinations", "POST", { type: "slack", name: "Slack", url: "https://hooks.slack.com/services/x" })).json()) as {
    destination: { id: string };
  };
  const hb = (await (await send("/heartbeats", "POST", { name: "Backup", intervalSeconds: 3600 })).json()) as { id: string };

  expect((await send(`/rules/${rule.id}`, "DELETE")).status).toBe(200);
  expect((await send(`/rules/${rule.id}`, "DELETE")).status).toBe(404);
  expect((await send(`/rules/${rule.id}/evaluate`, "POST")).status).toBe(404);
  expect(((await (await send("/rules", "GET")).json()) as { rules: unknown[] }).rules).toEqual([]);

  expect((await send(`/destinations/${destination.destination.id}`, "DELETE")).status).toBe(200);
  expect((await send(`/destinations/${destination.destination.id}`, "GET")).status).toBe(404);
  expect(((await (await send("/destinations", "GET")).json()) as { destinations: unknown[] }).destinations).toEqual([]);

  expect((await send(`/heartbeats/${hb.id}`, "DELETE")).status).toBe(200);
  expect((await send(`/heartbeats/${hb.id}`, "GET")).status).toBe(404);
  expect(((await (await send("/heartbeats", "GET")).json()) as { heartbeats: unknown[] }).heartbeats).toEqual([]);
});

test("an incident of a deleted rule still loads, lists and resolves", async () => {
  const { alerts, send } = await signedIn();
  const rule = (await (await send("/rules", "POST", { name: "Errors", query, comparator: "gt", threshold: 10, windowMinutes: 5 })).json()) as { id: string };
  const { incident } = await alerts.openIncident({ sourceKind: "rule", sourceId: rule.id, title: "Errors", groupKey: "", severity: "critical", at: 1 });
  expect((await send(`/rules/${rule.id}`, "DELETE")).status).toBe(200);
  const detail = await send(`/incidents/${incident.id}`, "GET");
  expect(detail.status).toBe(200);
  const body = (await detail.json()) as { incident: { title: string; ruleId: string; status: string }; events: Array<{ detail: string | null }> };
  expect(body.incident).toMatchObject({ title: "Errors", ruleId: rule.id, status: "resolved" });
  expect(body.events.at(-1)?.detail).toBe("The rule was deleted.");
  const list = (await (await send(`/incidents?sourceId=${rule.id}`, "GET")).json()) as { incidents: Array<{ id: string }> };
  expect(list.incidents.map((i) => i.id)).toEqual([incident.id]);
  expect((await send(`/incidents/${incident.id}/resolve`, "POST")).status).toBe(200);
});

test("a rule checks at most five times per window, with no gaps, and reminds no faster than it checks", async () => {
  const { send } = await signedIn();
  const rule = (body: Record<string, unknown>) => send("/rules", "POST", { name: "Schedule", query, comparator: "gt", threshold: 1, ...body });
  const tooOften = await rule({ windowMinutes: 60, evaluationIntervalMinutes: 5 });
  expect(tooOften.status).toBe(400);
  expect(((await tooOften.json()) as { message?: string; error?: string }).message ?? "").toContain("12 minutes");
  expect((await rule({ windowMinutes: 10, evaluationIntervalMinutes: 15 })).status).toBe(400);
  expect((await rule({ windowMinutes: 30, evaluationIntervalMinutes: 10, renotifyMinutes: 5 })).status).toBe(400);

  // With no interval, the shortest the window allows.
  const defaulted = await rule({ windowMinutes: 60 });
  expect(defaulted.status).toBe(201);
  const created = (await defaulted.json()) as { id: string; evaluationIntervalMinutes: number; version: number };
  expect(created.evaluationIntervalMinutes).toBe(12);

  // A change is checked against the rule as it will be.
  expect((await send(`/rules/${created.id}`, "PATCH", { version: created.version, evaluationIntervalMinutes: 2 })).status).toBe(400);
  expect((await send(`/rules/${created.id}`, "PATCH", { version: created.version, windowMinutes: 120, evaluationIntervalMinutes: 30 })).status).toBe(200);
});

test("another workspace's alerts answer 403 as if it did not exist", async () => {
  const { env, base, send } = await signedIn();
  const rule = (await (await send("/rules", "POST", { name: "Errors", query, comparator: "gt", threshold: 10, windowMinutes: 5 })).json()) as { id: string };
  const bob = await testMember(env, app, { email: "bob@example.com", name: "Bob" });
  for (const [path, method] of [
    [`${base}/rules`, "GET"],
    [`${base}/rules/${rule.id}`, "GET"],
    [`${base}/rules/${rule.id}`, "DELETE"],
    [`${base}/heartbeats`, "POST"],
  ] as const) {
    const res = await bob.send(path, method, method === "POST" ? { name: "x", intervalSeconds: 60 } : undefined);
    expect(res.status).toBe(403);
    expect(((await res.json()) as { message: string }).message).toBe("Workspace not found");
  }
  expect(((await (await bob.send(`/api/v1/alerts/${bob.workspace.id}/rules`)).json()) as { rules: unknown[] }).rules).toEqual([]);
});

test("rules, destinations and heartbeats record who made and last changed them, by user id", async () => {
  const { env, ada, base, send } = await signedIn();
  const bob = await testMember(env, app, { email: "bob@example.com", name: "Bob", workspace: ada.workspace });
  const rule = (await (await send("/rules", "POST", { name: "Errors", query, comparator: "gt", threshold: 10, windowMinutes: 5 })).json()) as {
    id: string;
    createdBy: string;
    lastEditedBy: string;
  };
  expect(rule).toMatchObject({ createdBy: ada.user.id, lastEditedBy: ada.user.id });
  const edited = (await (await bob.send(`${base}/rules/${rule.id}`, "PATCH", { version: 1, threshold: 20 })).json()) as { createdBy: string; lastEditedBy: string };
  expect(edited).toMatchObject({ createdBy: ada.user.id, lastEditedBy: bob.user.id });

  const destination = (await (await send("/destinations", "POST", { type: "slack", name: "Slack", url: "https://hooks.slack.com/services/x" })).json()) as {
    destination: { createdBy: string };
  };
  expect(destination.destination.createdBy).toBe(ada.user.id);
  const hb = (await (await bob.send(`${base}/heartbeats`, "POST", { name: "Backup", intervalSeconds: 3600 })).json()) as { createdBy: string; lastEditedBy: string };
  expect(hb).toMatchObject({ createdBy: bob.user.id, lastEditedBy: bob.user.id });
});

test("the OpenAPI document names the workspace in every alerts path", async () => {
  const { call } = await signedIn();
  const doc = (await (await call("/api/openapi.json")).json()) as { paths: Record<string, unknown> };
  const paths = Object.keys(doc.paths).filter((path) => path.startsWith("/api/v1/alerts"));
  expect(paths.length).toBeGreaterThan(10);
  expect(paths.every((path) => path.startsWith("/api/v1/alerts/{workspaceId}/"))).toBe(true);
});

test("each rule and heartbeat gets its own alert object: configured on create and edit, read for status, removed on delete", async () => {
  const { env, ada, send } = await signedIn();
  const objects = (env.DurableAlert as unknown as { objects: Map<string, { timing: unknown }> }).objects;
  const rule = (await (await send("/rules", "POST", { name: "Errors", query, comparator: "gt", threshold: 10, windowMinutes: 5, evaluationIntervalMinutes: 2 })).json()) as {
    id: string;
    version: number;
  };
  expect(objects.get(`${ada.workspace.id}:${rule.id}`)?.timing).toEqual({ every: 120, now: true });
  await getAlertStub(env, ada.workspace.id, rule.id).recordEvaluation({ at: 123, error: "boom" });
  // Once it has run, an edit that keeps its query only moves the schedule.
  await send(`/rules/${rule.id}`, "PATCH", { version: rule.version, evaluationIntervalMinutes: 5 });
  expect(objects.get(`${ada.workspace.id}:${rule.id}`)?.timing).toEqual({ every: 300, now: false });
  const listed = (await (await send("/rules")).json()) as { rules: Array<{ id: string; lastEvaluatedAt: number; lastError: string; status: string }> };
  expect(listed.rules).toMatchObject([{ id: rule.id, lastEvaluatedAt: 123, lastError: "boom", status: "error" }]);

  const hb = (await (await send("/heartbeats", "POST", { name: "Backup", intervalSeconds: 3600 })).json()) as { id: string; createdAt: number; status: string };
  expect(hb.status).toBe("pending");
  await getAlertStub(env, ada.workspace.id, hb.id).ping({ fail: false, at: hb.createdAt + 5 });
  expect(await (await send(`/heartbeats/${hb.id}`)).json()).toMatchObject({ status: "up", lastPingAt: hb.createdAt + 5 });

  expect((await send(`/rules/${rule.id}`, "DELETE")).status).toBe(200);
  expect((await send(`/heartbeats/${hb.id}`, "DELETE")).status).toBe(200);
  expect(await getAlertStub(env, ada.workspace.id, rule.id).getState()).toBeNull();
  expect(await getAlertStub(env, ada.workspace.id, hb.id).getState()).toBeNull();
});

test("rules, destinations, heartbeats and incidents are internal events, attributed to the member", async () => {
  const { env, ada, alerts, send } = await signedIn();
  const ws = ada.workspace.id;
  const rule = (await (await send("/rules", "POST", { name: "Errors", query, comparator: "gt", threshold: 10, windowMinutes: 5 })).json()) as { id: string };
  await send(`/rules/${rule.id}`, "PATCH", { version: 1, threshold: 20 });
  const created = (await (await send("/destinations", "POST", { type: "webhook", name: "Hook", url: "https://hooks.example.com/in?token=s3cret" })).json()) as {
    destination: { id: string };
    signingSecret: string;
  };
  await send(`/destinations/${created.destination.id}`, "PATCH", { version: 1, name: "Hook 2", url: "https://hooks.example.com/other?token=s3cret2" });
  setAlertDepsForTests(() => ({ query: async () => ({}) as QueryResult, deliver: async () => ({ ok: true, status: 200, error: null, attempts: 1 }) }));
  await send(`/destinations/${created.destination.id}/test`, "POST");
  const hb = (await (await send("/heartbeats", "POST", { name: "Backup", intervalSeconds: 3600 })).json()) as { id: string; token: string };
  await send(`/heartbeats/${hb.id}`, "PATCH", { version: 1, name: "Nightly backup" });
  const { incident } = await alerts.openIncident({ sourceKind: "rule", sourceId: "alr_x", title: "Errors", groupKey: "", severity: "critical", at: 1 });
  await send(`/incidents/${incident.id}/acknowledge`, "POST");
  await send(`/incidents/${incident.id}/resolve`, "POST");
  // Deleting a rule resolves its open incidents.
  const { incident: ofRule } = await alerts.openIncident({ sourceKind: "rule", sourceId: rule.id, title: "Errors", groupKey: "", severity: "critical", at: 1 });
  await send(`/rules/${rule.id}`, "DELETE");
  await send(`/destinations/${created.destination.id}`, "DELETE");
  await send(`/heartbeats/${hb.id}`, "DELETE");

  const events = await sentEvents(env);
  const types = events.map((event) => event.type).filter((type) => !type.startsWith("workspace") && type !== "user.created" && type !== "session.created");
  expect(types).toEqual([
    "alert_rule.created",
    "alert_rule.updated",
    "destination.created",
    "destination.updated",
    "alert_notification.sent",
    "heartbeat.created",
    "heartbeat.updated",
    "incident.acknowledged",
    "incident.resolved",
    "alert_rule.deleted",
    "incident.resolved",
    "destination.deleted",
    "heartbeat.deleted",
  ]);
  const of = (type: string) => events.filter((event) => event.type === type);
  for (const type of types) for (const event of of(type)) expect(event).toMatchObject({ workspaceId: ws, origin: "web", actor: { type: "user", id: ada.user.id } });
  expect(of("alert_rule.updated")[0]?.data.changes).toEqual(["threshold"]);
  expect(of("destination.updated")[0]?.data.changes).toEqual(["name", "secret"]);
  expect(of("alert_notification.sent")[0]?.data).toMatchObject({ kind: "test", destinationId: created.destination.id, incidentId: null });
  expect(of("heartbeat.updated")[0]?.data.changes).toEqual(["name"]);
  expect(of("incident.resolved").map((event) => [event.resource.id, event.data.how])).toEqual([
    [incident.id, "manual"],
    [ofRule.id, "removed"],
  ]);
  // No webhook URL, signing secret or heartbeat ping token in any event.
  const text = JSON.stringify(events);
  for (const secret of ["s3cret", "/in?", created.signingSecret, hb.token]) expect(text).not.toContain(secret);
});

test("a preview and a manual evaluation are internal events, failed ones too", async () => {
  const { env, send } = await signedIn();
  const rule = (await (await send("/rules", "POST", { name: "Errors", query, comparator: "gt", threshold: 10, windowMinutes: 5 })).json()) as { id: string };
  setAlertDepsForTests(() => ({
    query: async () =>
      ({
        calculations: [
          {
            alias: "count",
            calculation: "count",
            series: [],
            aggregates: [{ value: 12, count: 12, interval: 60, sampleInterval: 1, groups: [{ key: "$metadata.service", value: "api" }] }],
          },
        ],
      }) as unknown as QueryResult,
    deliver: async () => ({ ok: true, status: 200, error: null, attempts: 1 }),
  }));
  await send("/rules/preview", "POST", { query, comparator: "gt", threshold: 10, windowMinutes: 5 });
  await send(`/rules/${rule.id}/evaluate`, "POST");
  setAlertDepsForTests(() => ({
    query: async () => {
      throw new Error("lake down");
    },
    deliver: async () => ({ ok: true, status: 200, error: null, attempts: 1 }),
  }));
  expect((await send(`/rules/${rule.id}/evaluate`, "POST")).status).toBe(500);

  const [preview] = await sentEvents(env, "alert_rule.previewed");
  expect(preview).toMatchObject({ resource: { type: "alert_rule", id: "draft" }, data: { groups: 1, breaching: 1, ok: true } });
  const evaluations = await sentEvents(env, "alert_rule.evaluated");
  expect(evaluations.map((event) => [event.resource.id, event.data.manual, event.data.ok, event.data.breaching])).toEqual([
    [rule.id, true, true, 1],
    [rule.id, true, false, 0],
  ]);
  expect(evaluations[1]?.data.error).toContain("lake down");
});
