import { expect, test } from "bun:test";
import type { fakeAlertNamespace } from "../../../../packages/durable-alerts/test/fake-namespace";
import { getAlertStub } from "@loglane/durable-alerts/stub";
import type { HeartbeatInput, RuleInput } from "@loglane/durable-workspaces/operations/alerts";
import { getWorkspaceStub } from "@loglane/durable-workspaces/stub";
import { createUser } from "@loglane/store/users";
import { softDeleteWorkspace } from "@loglane/store/workspaces";
import type { QueryRequest, QueryResult } from "@loglane/telemetry/query";
import type { Bindings } from "../bindings";
import { createWorkspaceForUser } from "../domains/workspaces";
import { sentEvents, testEnv } from "../test-env";
import type { AlertMessage, DeliveryResult } from "./delivery";
import { configureHeartbeat, configureRule, heartbeatWithState, quietAfterManualResolve, removeAlert, ruleWithState } from "./objects";
import { type AlertDeps, consumeAlertTicks, previewRule, runAlert } from "./scheduler";

// A workspace with its object, and helpers that do what the routes do: write the definition to the
// workspace's object, then configure the alert's own object.
async function makeEnv() {
  const env = testEnv({ APP_URL: "https://app.example.com" });
  const user = await createUser(env, { email: "ada@example.com", source: "email", emailVerified: true, name: "Ada" });
  const workspace = await createWorkspaceForUser(env, user, { name: "Acme", slug: "acme" });
  return { env, workspace, user, ...helpers(env, workspace.id) };
}

function helpers(env: Bindings, workspaceId: string) {
  const alerts = getWorkspaceStub(env, workspaceId).alerts;
  const createRule = async (input: RuleInput) => {
    const rule = await alerts.createRule(input);
    await configureRule(env, workspaceId, rule);
    return rule;
  };
  const createHeartbeat = async (input: HeartbeatInput) => {
    const monitor = await alerts.createHeartbeat(input);
    await configureHeartbeat(env, workspaceId, monitor);
    return monitor;
  };
  const run = (alertId: string, kind: "rule" | "heartbeat", at: number, deps?: AlertDeps) => runAlert(env, { workspaceId, alertId, kind, at }, deps);
  const ruleState = async (id: string) => ruleWithState(env, workspaceId, (await alerts.getRule(id)) as NonNullable<Awaited<ReturnType<typeof alerts.getRule>>>);
  const heartbeat = async (id: string) => heartbeatWithState(env, workspaceId, (await alerts.getHeartbeat(id)) as NonNullable<Awaited<ReturnType<typeof alerts.getHeartbeat>>>);
  const ping = (id: string, fail: boolean, at: number) => getAlertStub(env, workspaceId, id).ping({ fail, at });
  const namespace = env.DurableAlert as unknown as ReturnType<typeof fakeAlertNamespace>;
  return { alerts, createRule, createHeartbeat, run, ruleState, heartbeat, ping, namespace };
}

// A fake engine: each call answers with the next value map (group value -> number; "" for ungrouped).
function fakeDeps(values: Array<Record<string, number> | Error>) {
  const requests: QueryRequest[] = [];
  const sent: Array<{ destinationId: string; message: AlertMessage }> = [];
  const deps: AlertDeps = {
    query: async (request) => {
      requests.push(request);
      const next = values.shift() ?? {};
      if (next instanceof Error) throw next;
      const grouped = Boolean(request.parameters?.groupBys?.length);
      const aggregates = Object.entries(next).map(([group, value]) => ({
        value,
        count: 1,
        interval: 60,
        sampleInterval: 1,
        groups: grouped ? [{ key: "$metadata.service", value: group }] : [],
      }));
      return { calculations: [{ alias: "count", calculation: "count", aggregates, series: [] }] } as unknown as QueryResult;
    },
    deliver: async (_env, _workspaceId, destination, message): Promise<DeliveryResult> => {
      sent.push({ destinationId: destination.id, message });
      return { ok: true, status: 200, error: null, attempts: 1 };
    },
  };
  return { deps, requests, sent };
}

const MIN = 60_000;
const grouped = { view: "calculations", calculations: [{ operator: "count" }], groupBys: [{ type: "string", value: "$metadata.service" }] };
const ungrouped = { view: "calculations", calculations: [{ operator: "count" }] };

test("a grouped rule opens one incident per breaching group, renotifies, and resolves", async () => {
  const { alerts, createRule, run, ruleState } = await makeEnv();
  const { destination } = await alerts.createDestination({ type: "slack", name: "Slack", url: "https://hooks.slack.com/services/x" });
  const rule = await createRule({ name: "Errors", query: grouped, comparator: "gt", threshold: 10, windowMinutes: 5, renotifyMinutes: 3, destinationIds: [destination.id] });
  const { deps, requests, sent } = fakeDeps([
    { api: 50, web: 1 },
    { api: 60, web: 2 },
    { api: 70, web: 3 },
    { api: 80, web: 4 },
    { api: 90, web: 5 },
    { api: 1, web: 1 },
    { api: 1, web: 1 },
  ]);
  const t0 = Date.now();
  const tick = (n: number) => run(rule.id, "rule", t0 + n * MIN, deps);
  expect(await tick(0)).toBe("evaluated");
  // The window is the rule's, not the query's range, and the group count is capped.
  expect((requests[0]?.timeframe.to ?? 0) - (requests[0]?.timeframe.from ?? 0)).toBe(5 * MIN);
  expect(requests[0]?.parameters?.limit).toBe(51);
  expect(await alerts.listIncidents()).toEqual([]);

  await tick(1);
  const [incident] = await alerts.listIncidents({ status: "open" });
  expect(incident).toMatchObject({ groupKey: '["api"]', groupLabel: "api", lastValue: 60, threshold: 10, severity: "warning" });
  expect(sent.map((s) => s.message.event)).toEqual(["incident.opened"]);

  await tick(2);
  await tick(3);
  expect(sent.map((s) => s.message.event)).toEqual(["incident.opened"]);
  await tick(4);
  expect(sent.map((s) => s.message.event)).toEqual(["incident.opened", "incident.renotified"]);

  await tick(5);
  await tick(6);
  expect(await alerts.listIncidents({ status: "open" })).toEqual([]);
  expect(sent.map((s) => s.message.event)).toEqual(["incident.opened", "incident.renotified", "incident.resolved"]);
  const kinds = (await alerts.listIncidentEvents(incident?.id as string)).map((e) => e.kind);
  expect(kinds).toEqual(["opened", "notified", "renotified", "notified", "resolved", "notified"]);
  const { rule: shown, states } = await ruleState(rule.id);
  expect(shown).toMatchObject({ lastError: null, lastEvaluatedAt: t0 + 6 * MIN });
  expect(states.map((s) => s.groupLabel).sort()).toEqual(["api", "web"]);
});

test("a healthy rule with nothing open never asks the workspace's object for incidents", async () => {
  const { env, workspace, createRule, run } = await makeEnv();
  const rule = await createRule({ name: "Quiet", query: ungrouped, comparator: "gt", threshold: 10, windowMinutes: 5 });
  const object = (env.DurableWorkspace as unknown as { objects: Map<string, { alerts: Record<string, (...a: unknown[]) => unknown> }> }).objects.get(workspace.id);
  let lookups = 0;
  const original = object?.alerts.listOpenIncidentsFor;
  if (object && original)
    object.alerts.listOpenIncidentsFor = (...args: unknown[]) => {
      lookups++;
      return original(...args);
    };
  const { deps } = fakeDeps([{ "": 1 }, { "": 2 }, { "": 50 }]);
  const t0 = Date.now();
  await run(rule.id, "rule", t0, deps);
  await run(rule.id, "rule", t0 + MIN, deps);
  expect(lookups).toBe(0);
  await run(rule.id, "rule", t0 + 2 * MIN, deps);
  expect(lookups).toBe(1);
});

test("each rule schedules itself on its evaluation interval, and query errors are recorded on it", async () => {
  const { workspace, createRule, run, ruleState, namespace } = await makeEnv();
  const rule = await createRule({ name: "Slow", query: ungrouped, comparator: "gt", threshold: 1, windowMinutes: 5, evaluationIntervalMinutes: 5 });
  // A new rule runs once straight away, then every 5 minutes.
  expect(namespace.objects.get(`${workspace.id}:${rule.id}`)?.timing).toEqual({ every: 300, now: true });
  expect(namespace.ticks).toMatchObject([{ workspaceId: workspace.id, alertId: rule.id, kind: "rule" }]);
  const { deps } = fakeDeps([new Error("Querying is not set up")]);
  expect(await run(rule.id, "rule", Date.now(), deps)).toBe("failed");
  expect((await ruleState(rule.id)).rule.lastError).toBe("Querying is not set up");
});

test("a manual resolve while breaching does not reopen until a healthy tick", async () => {
  const { env, workspace, alerts, createRule, run } = await makeEnv();
  const rule = await createRule({ name: "Latency", query: ungrouped, comparator: "gt", threshold: 10, windowMinutes: 5, consecutiveBreaches: 1, consecutiveHealthy: 1 });
  const { deps } = fakeDeps([{ "": 50 }, { "": 50 }, { "": 50 }, { "": 1 }, { "": 50 }]);
  const t0 = Date.now();
  await run(rule.id, "rule", t0, deps);
  const [incident] = await alerts.listIncidents({ status: "open" });
  const resolved = await alerts.resolveIncidentByHand(incident?.id as string, null);
  await quietAfterManualResolve(env, workspace.id, resolved, t0 + 30_000);
  await run(rule.id, "rule", t0 + MIN, deps);
  await run(rule.id, "rule", t0 + 2 * MIN, deps);
  expect(await alerts.listIncidents({ status: "open" })).toEqual([]);
  await run(rule.id, "rule", t0 + 3 * MIN, deps);
  await run(rule.id, "rule", t0 + 4 * MIN, deps);
  expect(await alerts.listIncidents({ status: "open" })).toHaveLength(1);
});

test("no data: an ungrouped rule alerts when asked to", async () => {
  const { alerts, createRule, run } = await makeEnv();
  const rule = await createRule({ name: "Silence", query: ungrouped, comparator: "lt", threshold: 1, windowMinutes: 5, noData: "alert", consecutiveBreaches: 1 });
  const { deps } = fakeDeps([{}]);
  await run(rule.id, "rule", Date.now(), deps);
  expect(await alerts.listIncidents({ status: "open" })).toMatchObject([{ title: "Silence", lastValue: null }]);
});

test("the preview compares each group with the threshold and changes nothing", async () => {
  const { deps } = fakeDeps([{ api: 50, web: 1 }]);
  const preview = await previewRule(deps, { query: grouped, comparator: "gt", threshold: 10, windowMinutes: 15 }, 1_000_000);
  expect(preview).toMatchObject({ from: 1_000_000 - 15 * MIN, to: 1_000_000, calculation: "count", truncated: false });
  expect(preview.groups.map((g) => [g.groupLabel, g.value, g.status])).toEqual([
    ["api", 50, "breached"],
    ["web", 1, "healthy"],
  ]);
  const empty = fakeDeps([{}]);
  expect((await previewRule(empty.deps, { query: ungrouped, comparator: "gt", threshold: 10, windowMinutes: 15 }, 1)).groups).toMatchObject([{ status: "skipped", value: null }]);
});

test("a heartbeat waits for its deadline, goes down when overdue, and resolves when pings resume", async () => {
  const { workspace, alerts, createHeartbeat, run, heartbeat, ping, namespace } = await makeEnv();
  const { destination } = await alerts.createDestination({ type: "slack", name: "Slack", url: "https://hooks.slack.com/services/x" });
  const hb = await createHeartbeat({ name: "Nightly backup", intervalSeconds: 60, graceSeconds: 30, destinationIds: [destination.id] });
  // No polling: one alarm, a second past the deadline.
  expect(namespace.objects.get(`${workspace.id}:${hb.id}`)?.timing).toEqual({ at: hb.createdAt + 91_000, now: false });
  const { deps, sent } = fakeDeps([]);
  await run(hb.id, "heartbeat", hb.createdAt + 80_000, deps);
  expect((await heartbeat(hb.id)).status).toBe("pending");
  await run(hb.id, "heartbeat", hb.createdAt + 91_000, deps);
  expect((await heartbeat(hb.id)).status).toBe("down");
  const [incident] = await alerts.listIncidents({ status: "open" });
  expect(incident).toMatchObject({ sourceKind: "heartbeat", heartbeatId: hb.id, severity: "critical", title: "Nightly backup" });
  expect(sent.map((s) => [s.message.event, s.message.source?.kind])).toEqual([["incident.opened", "heartbeat"]]);

  // Back up: the ping queues an evaluation straight away, which resolves the incident.
  const ticksBefore = namespace.ticks.length;
  await ping(hb.id, false, hb.createdAt + 100_000);
  expect(namespace.ticks.length).toBe(ticksBefore + 1);
  await run(hb.id, "heartbeat", hb.createdAt + 101_000, deps);
  expect(await alerts.listIncidents({ status: "open" })).toEqual([]);
  expect(sent.map((s) => s.message.event)).toEqual(["incident.opened", "incident.resolved"]);
  expect(namespace.objects.get(`${workspace.id}:${hb.id}`)?.timing).toEqual({ at: hb.createdAt + 100_000 + 91_000, now: false });

  // A fail ping opens one at once.
  await ping(hb.id, true, hb.createdAt + 120_000);
  await run(hb.id, "heartbeat", hb.createdAt + 121_000, deps);
  expect(await alerts.listIncidents({ status: "open" })).toHaveLength(1);
});

test("deleted rules and heartbeats are not evaluated, and deleted destinations are not notified", async () => {
  const { env, workspace, alerts, createRule, createHeartbeat, run } = await makeEnv();
  const raw = () =>
    (env.DurableWorkspace as unknown as { objects: Map<string, { store: { db: { $client: { query: (q: string) => { run: (...a: unknown[]) => void } } } } }> }).objects.get(
      workspace.id,
    )?.store.db.$client;
  const { destination: live } = await alerts.createDestination({ type: "slack", name: "Live", url: "https://hooks.slack.com/services/a" });
  const { destination: gone } = await alerts.createDestination({ type: "slack", name: "Gone", url: "https://hooks.slack.com/services/b" });
  const deletedRule = await createRule({ name: "Deleted", query: ungrouped, comparator: "gt", threshold: 0, windowMinutes: 5, consecutiveBreaches: 1 });
  const rule = await createRule({
    name: "Errors",
    query: ungrouped,
    comparator: "gt",
    threshold: 10,
    windowMinutes: 5,
    consecutiveBreaches: 1,
    destinationIds: [live.id, gone.id],
  });
  const hb = await createHeartbeat({ name: "Backup", intervalSeconds: 60, destinationIds: [live.id] });
  await alerts.deleteRule(deletedRule.id);
  await removeAlert(env, workspace.id, deletedRule.id);
  await alerts.deleteHeartbeat(hb.id);
  await removeAlert(env, workspace.id, hb.id);
  await alerts.deleteDestination(gone.id);
  // Even if a rule still names a deleted destination (an edit racing the delete), it is not notified.
  raw()
    ?.query("UPDATE alert_rules SET destination_ids = ? WHERE id = ?")
    .run(JSON.stringify([live.id, gone.id]), rule.id);
  await configureRule(env, workspace.id, { ...rule, destinationIds: [live.id, gone.id] });

  const { deps, requests, sent } = fakeDeps([{ "": 50 }, { "": 50 }]);
  const at = hb.createdAt + 10 * MIN;
  expect(await run(deletedRule.id, "rule", at, deps)).toBe("skipped");
  expect(await run(hb.id, "heartbeat", at, deps)).toBe("skipped");
  expect(await run(rule.id, "rule", at, deps)).toBe("evaluated");
  expect(requests).toHaveLength(1);
  const open = await alerts.listIncidents({ status: "open" });
  expect(open.map((incident) => incident.sourceId)).toEqual([rule.id]);
  expect(sent.map((s) => s.destinationId)).toEqual([live.id]);
});

test("notifications link into the app under the workspace's slug", async () => {
  const { alerts, createRule, run } = await makeEnv();
  const { destination } = await alerts.createDestination({ type: "slack", name: "Slack", url: "https://hooks.slack.com/services/x" });
  const rule = await createRule({ name: "Errors", query: ungrouped, comparator: "gt", threshold: 1, windowMinutes: 5, consecutiveBreaches: 1, destinationIds: [destination.id] });
  const { deps, sent } = fakeDeps([{ "": 50 }]);
  await run(rule.id, "rule", Date.now(), deps);
  const links = sent[0]?.message.links;
  expect(links?.incident).toMatch(/^https:\/\/app\.example\.com\/acme\/alerts\/incidents\/.+/);
  expect(links?.source).toBe(`https://app.example.com/acme/alerts/rules/${rule.id}`);
});

test("an alert's tick names its workspace: another workspace's id finds nothing", async () => {
  const { env, alerts, createRule } = await makeEnv();
  const user = await createUser(env, { email: "bob@example.com", source: "email", emailVerified: true, name: "Bob" });
  const other = await createWorkspaceForUser(env, user, { name: "Other", slug: "other" });
  const ours = await createRule({ name: "Ours", query: ungrouped, comparator: "gt", threshold: 1, windowMinutes: 5, consecutiveBreaches: 1 });
  const { deps, requests } = fakeDeps([{ "": 50 }]);
  expect(await runAlert(env, { workspaceId: other.id, alertId: ours.id, kind: "rule", at: Date.now() }, deps)).toBe("skipped");
  expect(requests).toHaveLength(0);
  expect(await alerts.listIncidents({ status: "open" })).toEqual([]);
  expect(await getWorkspaceStub(env, other.id).alerts.listIncidents({ status: "open" })).toEqual([]);
});

const message = (body: unknown) => {
  const outcome = { acked: false, retried: false };
  const ack = () => {
    outcome.acked = true;
  };
  const retry = () => {
    outcome.retried = true;
  };
  return { body, ack, retry, outcome };
};

test("the queue consumer runs each alert once per batch, acks, and removes the alerts of a deleted workspace", async () => {
  const { env, workspace, user, createRule } = await makeEnv();
  const rule = await createRule({ name: "Errors", query: ungrouped, comparator: "gt", threshold: 1, windowMinutes: 5, consecutiveBreaches: 1 });
  const gone = await createWorkspaceForUser(env, user, { name: "Gone", slug: "gone" });
  const goneRule = await helpers(env, gone.id).createRule({ name: "Gone", query: ungrouped, comparator: "gt", threshold: 1, windowMinutes: 5, consecutiveBreaches: 1 });
  await softDeleteWorkspace(env, gone.id, user.id);
  const now = Date.now();
  const { deps, requests } = fakeDeps([{ "": 50 }, { "": 50 }]);
  const batch = [
    message({ workspaceId: workspace.id, alertId: rule.id, kind: "rule", at: now - 1000 }),
    message({ workspaceId: workspace.id, alertId: rule.id, kind: "rule", at: now }),
    message({ workspaceId: gone.id, alertId: goneRule.id, kind: "rule", at: now }),
    message({ workspaceId: "ws_stale", alertId: "alr_x", kind: "rule", at: now - 60 * MIN }),
    message({ workspaceId: workspace.id, at: now }),
    message({ nonsense: true }),
  ];
  await consumeAlertTicks(env, batch, { now, deps: () => deps });
  expect(requests).toHaveLength(1);
  expect(batch.every((m) => m.outcome.acked && !m.outcome.retried)).toBe(true);
  expect(await getAlertStub(env, gone.id, goneRule.id).getState()).toBeNull();
});

test("a tick that fails as a whole is retried", async () => {
  const { env, workspace, createRule } = await makeEnv();
  const rule = await createRule({ name: "Errors", query: ungrouped, comparator: "gt", threshold: 1, windowMinutes: 5 });
  const broken = { ...env, DB: undefined } as unknown as typeof env;
  const batch = [message({ workspaceId: workspace.id, alertId: rule.id, kind: "rule", at: Date.now() })];
  await consumeAlertTicks(broken, batch);
  expect(batch[0]?.outcome).toEqual({ acked: false, retried: true });
});

test("each scheduled evaluation is an internal event from the alert evaluator, with what it opened, resolved and notified", async () => {
  const { env, workspace, alerts, createRule, run } = await makeEnv();
  const { destination } = await alerts.createDestination({ type: "slack", name: "Slack", url: "https://hooks.slack.com/services/secret-path" });
  const rule = await createRule({ name: "Errors", query: grouped, comparator: "gt", threshold: 10, windowMinutes: 5, destinationIds: [destination.id] });
  const { deps } = fakeDeps([{ api: 50 }, { api: 60 }, { api: 1 }, { api: 1 }, new Error("lake down")]);
  const t0 = Date.now();
  for (let n = 0; n < 5; n++) await run(rule.id, "rule", t0 + n * MIN, deps);

  const events = await sentEvents(env, "alert_rule.evaluated", "incident.opened", "incident.resolved", "alert_notification.sent", "alert_notification.failed");
  for (const event of events) expect(event).toMatchObject({ workspaceId: workspace.id, origin: "system:alerts", actor: { type: "system" } });
  expect(events.map((event) => event.type)).toEqual([
    "alert_rule.evaluated",
    "incident.opened",
    "alert_rule.evaluated",
    "alert_notification.sent",
    "alert_rule.evaluated",
    "incident.resolved",
    "alert_rule.evaluated",
    "alert_notification.sent",
    "alert_rule.evaluated",
  ]);
  const evaluations = events.filter((event) => event.type === "alert_rule.evaluated").map((event) => event.data);
  expect(evaluations.map((data) => [data.manual, data.ok, data.breaching, data.opened, data.resolved])).toEqual([
    [false, true, 1, 0, 0],
    [false, true, 1, 1, 0],
    [false, true, 0, 0, 0],
    [false, true, 0, 0, 1],
    [false, false, 0, 0, 0],
  ]);
  expect(evaluations[4]?.error).toContain("lake down");
  expect(events.find((event) => event.type === "incident.resolved")?.data.how).toBe("automatic");
  expect(events.find((event) => event.type === "alert_notification.sent")?.data).toMatchObject({
    destinationId: destination.id,
    destinationKind: "slack",
    kind: "incident.opened",
  });
  expect(JSON.stringify(events)).not.toContain("secret-path");
});

test("each heartbeat check is an internal event, without the ping token", async () => {
  const { env, createHeartbeat, run } = await makeEnv();
  const hb = await createHeartbeat({ name: "Nightly backup", intervalSeconds: 60, graceSeconds: 30, destinationIds: [] });
  const { deps } = fakeDeps([]);
  await run(hb.id, "heartbeat", hb.createdAt + 80_000, deps);
  await run(hb.id, "heartbeat", hb.createdAt + 91_000, deps);
  const checks = await sentEvents(env, "heartbeat.checked");
  expect(checks.map((event) => [event.resource.id, event.data.status, event.data.opened])).toEqual([
    [hb.id, "pending", false],
    [hb.id, "down", true],
  ]);
  expect(await sentEvents(env, "incident.opened")).toHaveLength(1);
  expect(JSON.stringify(await sentEvents(env))).not.toContain(hb.token);
});

test("a destination that is slow or fails cannot lose a rule's counters", async () => {
  const { alerts, createRule, run, ruleState } = await makeEnv();
  const { destination } = await alerts.createDestination({ type: "slack", name: "Slack", url: "https://hooks.slack.com/services/x" });
  const rule = await createRule({ name: "Errors", query: ungrouped, comparator: "gt", threshold: 1, windowMinutes: 5, consecutiveBreaches: 1, destinationIds: [destination.id] });
  const { deps } = fakeDeps([{ "": 50 }]);
  let statesWhenSent: unknown;
  const outcome = await run(rule.id, "rule", Date.now(), {
    ...deps,
    deliver: async () => {
      statesWhenSent = (await ruleState(rule.id)).states;
      throw new Error("connection reset");
    },
  });
  expect(outcome).toBe("evaluated");
  expect(statesWhenSent).toMatchObject([{ consecutiveBreaches: 1, lastStatus: "breached" }]);
  expect((await ruleState(rule.id)).rule.lastError).toBeNull();
});

test("a late heartbeat tick is still checked, at the current time; a late rule tick is dropped", async () => {
  const { env, workspace, alerts, createRule, createHeartbeat, heartbeat } = await makeEnv();
  const hb = await createHeartbeat({ name: "Backup", intervalSeconds: 60, graceSeconds: 0 });
  const rule = await createRule({ name: "Errors", query: ungrouped, comparator: "gt", threshold: 1, windowMinutes: 5, consecutiveBreaches: 1 });
  const { deps, requests } = fakeDeps([{ "": 50 }]);
  const at = hb.createdAt + 61_000;
  const batch = [message({ workspaceId: workspace.id, alertId: hb.id, kind: "heartbeat", at }), message({ workspaceId: workspace.id, alertId: rule.id, kind: "rule", at })];
  await consumeAlertTicks(env, batch, { now: at + 60 * MIN, deps: () => deps });
  expect(batch.map((m) => m.outcome.acked)).toEqual([true, true]);
  expect(requests).toHaveLength(0);
  expect((await heartbeat(hb.id)).status).toBe("down");
  expect(await alerts.listIncidents({ status: "open" })).toMatchObject([{ heartbeatId: hb.id, openedAt: at + 60 * MIN }]);
});
