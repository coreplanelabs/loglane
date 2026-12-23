import { expect, test } from "bun:test";
import { testStore } from "../test/store";
import {
  acknowledgeIncident,
  addIncidentEvent,
  createDestination,
  createHeartbeat,
  createRule,
  deleteDestination,
  deleteHeartbeat,
  deleteRule,
  getDestination,
  getHeartbeat,
  getIncident,
  getRule,
  listDestinations,
  listHeartbeats,
  listIncidentEvents,
  listIncidents,
  listRules,
  openIncident,
  readDestinationSecret,
  resolveIncident,
  resolveIncidentByHand,
  updateDestination,
  updateHeartbeat,
  updateRule,
} from "./alerts";

const memoryKv = () => {
  const store = new Map<string, string>();
  return { get: async (key: string) => store.get(key) ?? null, put: async (key: string, value: string) => void store.set(key, value) } as unknown as KVNamespace;
};
const env = () => testStore();
const query = { view: "calculations", calculations: [{ operator: "count" }], groupBys: [{ type: "string", value: "$metadata.service" }] };
const rule = (patch: Record<string, unknown> = {}) => ({ name: "Errors", query, comparator: "gt" as const, threshold: 10, windowMinutes: 5, ...patch });

test("a rule is created with defaults, needs a complete calculation query, and checks its version", async () => {
  const e = env();
  const created = await createRule(e, rule());
  expect(created.id).toMatch(/^alr_/);
  expect(created).toMatchObject({
    enabled: true,
    severity: "warning",
    evaluationIntervalMinutes: 1,
    consecutiveBreaches: 2,
    consecutiveHealthy: 2,
    noData: "skip",
    renotifyMinutes: 60,
  });
  expect(created.query.groupBys).toHaveLength(1);
  await expect(createRule(e, rule({ query: { view: "events" } }))).rejects.toMatchObject({ statusCode: 400 });
  await expect(createRule(e, rule({ windowMinutes: 0 }))).rejects.toMatchObject({ statusCode: 400 });
  await expect(createRule(e, rule({ destinationIds: ["dest_nope"] }))).rejects.toMatchObject({ statusCode: 400 });

  const updated = await updateRule(e, created.id, { version: 1, threshold: 20 });
  expect(updated).toMatchObject({ threshold: 20, version: 2 });
  await expect(updateRule(e, created.id, { version: 1, threshold: 30 })).rejects.toMatchObject({ statusCode: 409 });
});

test("a heartbeat gets an hb_ id and token, and its interval is bounded", async () => {
  const e = env();
  const hb = await createHeartbeat(e, { name: "Backup", intervalSeconds: 3600, graceSeconds: 60 });
  expect(hb.id).toMatch(/^hb_/);
  expect(hb.token).toMatch(/^hb_/);
  expect("status" in hb).toBe(false);
  await expect(createHeartbeat(e, { name: "x", intervalSeconds: 30 })).rejects.toMatchObject({ statusCode: 400 });
});

test("enabled is stored as disabledAt: set once when disabled, cleared when enabled", async () => {
  const e = env();
  const r = await createRule(e, rule());
  expect(r).toMatchObject({ enabled: true, disabledAt: null });
  const off = await updateRule(e, r.id, { version: 1, enabled: false });
  expect(off.enabled).toBe(false);
  expect(off.disabledAt).toBeNumber();
  await Bun.sleep(2);
  const again = await updateRule(e, r.id, { version: 2, enabled: false, threshold: 3 });
  expect(again.disabledAt).toBe(off.disabledAt);
  expect(await updateRule(e, r.id, { version: 3, enabled: true })).toMatchObject({ enabled: true, disabledAt: null });

  const { destination } = await createDestination(e, { type: "email", name: "Ops", to: ["ops@example.com"], enabled: false });
  expect(destination.enabled).toBe(false);
  expect(destination.disabledAt).toBeNumber();
  await Bun.sleep(2);
  const renamed = await updateDestination(e, destination.id, { version: 1, name: "Ops 2", enabled: false });
  expect(renamed.disabledAt).toBe(destination.disabledAt);
  expect(await updateDestination(e, destination.id, { version: 2, enabled: true })).toMatchObject({ enabled: true, disabledAt: null });

  const hb = await createHeartbeat(e, { name: "Backup", intervalSeconds: 3600, enabled: false });
  expect(hb.enabled).toBe(false);
  expect(hb.disabledAt).toBeNumber();
  expect(await updateHeartbeat(e, hb.id, { version: 1, enabled: true })).toMatchObject({ enabled: true, disabledAt: null });
});

test("only one incident can be open per source and group", async () => {
  const e = env();
  const r = await createRule(e, rule());
  const params = { sourceKind: "rule" as const, sourceId: r.id, title: r.name, groupKey: '["api"]', severity: "warning" as const, at: 1 };
  const first = await openIncident(e, params);
  expect(first.created).toBe(true);
  expect(first.incident.id).toMatch(/^inc_/);
  const second = await openIncident(e, { ...params, at: 2 });
  expect(second).toMatchObject({ created: false, incident: { id: first.incident.id } });
  // Another group is another incident.
  expect((await openIncident(e, { ...params, groupKey: '["web"]' })).created).toBe(true);
  // Once resolved, the group can open again.
  await resolveIncident(e, first.incident.id, { at: 3, manual: false });
  expect((await openIncident(e, { ...params, at: 4 })).created).toBe(true);
  expect(await listIncidents(e, { status: "open" })).toHaveLength(2);
  expect(await listIncidentEvents(e, first.incident.id)).toMatchObject([{ kind: "opened" }, { kind: "resolved", detail: "Resolved automatically." }]);
});

test("acknowledging and resolving by hand are recorded", async () => {
  const e = env();
  const r = await createRule(e, rule());
  const { incident } = await openIncident(e, { sourceKind: "rule", sourceId: r.id, title: r.name, groupKey: "", severity: "critical", at: 1 });
  const acked = await acknowledgeIncident(e, incident.id, "me@example.com");
  expect(acked).toMatchObject({ acknowledgedBy: "me@example.com" });
  expect(acked.acknowledgedAt).toBeNumber();
  // Acknowledging twice is harmless.
  await acknowledgeIncident(e, incident.id, "other@example.com");
  const resolved = await resolveIncidentByHand(e, incident.id, "me@example.com");
  expect(resolved).toMatchObject({ status: "resolved", resolvedBy: "me@example.com" });
  await expect(acknowledgeIncident(e, incident.id, null)).rejects.toMatchObject({ statusCode: 409 });
  expect((await listIncidentEvents(e, incident.id)).map((event) => event.kind)).toEqual(["opened", "acknowledged", "resolved"]);
});

test("deleting a rule resolves its open incidents and keeps them", async () => {
  const e = env();
  const r = await createRule(e, rule());
  const { incident } = await openIncident(e, { sourceKind: "rule", sourceId: r.id, title: r.name, groupKey: "", severity: "warning", at: 1 });
  await deleteRule(e, r.id);
  expect(await getIncident(e, incident.id)).toMatchObject({ status: "resolved", resolvedBy: "rule deleted" });
});

test("destinations seal their URL and signing secret, and never hand them out", async () => {
  const e = env();
  const { destination, signingSecret } = await createDestination(e, { type: "webhook", name: "Hook", url: "https://hooks.example.com/abc?key=secret" });
  expect(destination.id).toMatch(/^dest_/);
  expect(signingSecret).toMatch(/^whsec_/);
  expect(destination.config).toEqual({ urlHost: "hooks.example.com" });
  expect(JSON.stringify(await listDestinations(e))).not.toContain("secret");
  const raw = (await e.DB.prepare("SELECT secret FROM alert_destinations").first<{ secret: string }>())?.secret ?? "";
  expect(raw).not.toContain("hooks.example.com");
  expect(await readDestinationSecret(e, destination.id)).toEqual({ url: "https://hooks.example.com/abc?key=secret", signingSecret: signingSecret as string });

  // A new URL keeps the signing secret.
  const updated = await updateDestination(e, destination.id, { version: 1, url: "https://other.example.com/x" });
  expect(updated.config.urlHost).toBe("other.example.com");
  expect(await readDestinationSecret(e, destination.id)).toEqual({ url: "https://other.example.com/x", signingSecret: signingSecret as string });

  const slack = await createDestination(e, { type: "slack", name: "Slack", url: "https://hooks.slack.com/services/x" });
  expect(slack.signingSecret).toBeNull();
  await expect(createDestination(e, { type: "slack", name: "Slack", url: "http://hooks.slack.com/x" })).rejects.toMatchObject({ statusCode: 400 });
  await expect(createDestination(e, { type: "webhook", name: "x", url: "not a url" })).rejects.toMatchObject({ statusCode: 400 });
});

test("email destinations check their recipients", async () => {
  const e = env();
  const { destination } = await createDestination(e, { type: "email", name: "Ops", to: ["Ops@Example.com", "ops@example.com", "b@example.org"] });
  expect(destination.config.to).toEqual(["ops@example.com", "b@example.org"]);
  await expect(createDestination(e, { type: "email", name: "x", to: ["nope"] })).rejects.toMatchObject({ statusCode: 400 });
  await expect(createDestination(e, { type: "email", name: "x", to: [] })).rejects.toMatchObject({ statusCode: 400 });
});

test("deleting a destination takes it off rules and heartbeats", async () => {
  const e = env();
  const { destination } = await createDestination(e, { type: "slack", name: "Slack", url: "https://hooks.slack.com/services/x" });
  const r = await createRule(e, rule({ destinationIds: [destination.id] }));
  const hb = await createHeartbeat(e, { name: "Backup", intervalSeconds: 3600, destinationIds: [destination.id] });
  await deleteDestination(e, destination.id);
  expect(await getDestination(e, destination.id)).toBeNull();
  expect((await getRule(e, r.id))?.destinationIds).toEqual([]);
  expect((await getHeartbeat(e, hb.id))?.destinationIds).toEqual([]);
});

test("incident events are kept in order", async () => {
  const e = env();
  const r = await createRule(e, rule());
  const { incident } = await openIncident(e, { sourceKind: "rule", sourceId: r.id, title: r.name, groupKey: "", severity: "warning", at: 1 });
  await addIncidentEvent(e, { incidentId: incident.id, kind: "notified", at: 2, destinationId: "dest_x", ok: false, detail: "HTTP 500" });
  const events = await listIncidentEvents(e, incident.id);
  expect(events.map((event) => [event.kind, event.ok])).toEqual([
    ["opened", null],
    ["notified", false],
  ]);
});

test("deleting a rule is soft: it is no longer listed or read, and its incidents stay readable", async () => {
  const e = env();
  const r = await createRule(e, rule());
  const kept = await createRule(e, rule({ name: "Kept" }));
  const { incident } = await openIncident(e, { sourceKind: "rule", sourceId: r.id, title: r.name, groupKey: "", severity: "warning", at: 1 });
  await deleteRule(e, r.id, "me@example.com");
  expect(await getRule(e, r.id)).toBeNull();
  expect((await listRules(e)).map((x) => x.id)).toEqual([kept.id]);
  await expect(updateRule(e, r.id, { version: 1, threshold: 1 })).rejects.toMatchObject({ statusCode: 404 });
  await expect(deleteRule(e, r.id)).rejects.toMatchObject({ statusCode: 404 });
  expect(await getIncident(e, incident.id)).toMatchObject({ title: "Errors", ruleId: r.id, status: "resolved" });
  expect((await listIncidents(e, { sourceId: r.id })).map((x) => x.id)).toEqual([incident.id]);
  const row = await e.DB.prepare("SELECT deleted_at, deleted_by FROM alert_rules WHERE id = ?").bind(r.id).first<{ deleted_at: number; deleted_by: string }>();
  expect(row?.deleted_at).toBeNumber();
  expect(row?.deleted_by).toBe("me@example.com");
  expect("deletedAt" in kept).toBe(false);
});

test("a deleted destination is not read, opened, edited or attachable", async () => {
  const e = env();
  const { destination } = await createDestination(e, { type: "webhook", name: "Hook", url: "https://hooks.example.com/abc" });
  await deleteDestination(e, destination.id);
  expect(await listDestinations(e)).toEqual([]);
  expect(await readDestinationSecret(e, destination.id)).toEqual({});
  await expect(updateDestination(e, destination.id, { version: 1, name: "x" })).rejects.toMatchObject({ statusCode: 404 });
  await expect(createRule(e, rule({ destinationIds: [destination.id] }))).rejects.toMatchObject({ statusCode: 400 });
  await expect(deleteDestination(e, destination.id)).rejects.toMatchObject({ statusCode: 404 });
  const row = await e.DB.prepare("SELECT deleted_at FROM alert_destinations WHERE id = ?").bind(destination.id).first<{ deleted_at: number }>();
  expect(row?.deleted_at).toBeNumber();
});

test("a deleted heartbeat is not listed and its incidents resolve", async () => {
  const e = env();
  const hb = await createHeartbeat(e, { name: "Backup", intervalSeconds: 3600 });
  const { incident } = await openIncident(e, { sourceKind: "heartbeat", sourceId: hb.id, title: hb.name, groupKey: "", severity: "critical", at: 1 });
  await deleteHeartbeat(e, hb.id, "me@example.com");
  expect(await getHeartbeat(e, hb.id)).toBeNull();
  expect(await listHeartbeats(e)).toEqual([]);
  await expect(updateHeartbeat(e, hb.id, { version: 1, name: "x" })).rejects.toMatchObject({ statusCode: 404 });
  expect(await getIncident(e, incident.id)).toMatchObject({ status: "resolved", resolvedBy: "heartbeat deleted" });
});

test("rules, destinations and heartbeats start with their creator as last editor and record who edits them", async () => {
  const e = { ...env(), KV: memoryKv() };
  const created = await createRule(e, rule({ createdBy: "usr_a" }));
  expect(created).toMatchObject({ createdBy: "usr_a", lastEditedBy: "usr_a" });
  expect(await updateRule(e, created.id, { version: 1, threshold: 20 })).toMatchObject({ lastEditedBy: "usr_a" });
  const edited = await updateRule(e, created.id, { version: 2, threshold: 30, editedBy: "usr_b" });
  expect(edited).toMatchObject({ createdBy: "usr_a", lastEditedBy: "usr_b", threshold: 30 });
  expect("editedBy" in edited).toBe(false);
  await deleteRule(e, created.id, "usr_c");
  expect(await e.DB.prepare("SELECT deleted_by, last_edited_by FROM alert_rules WHERE id = ?").bind(created.id).first()).toEqual({
    deleted_by: "usr_c",
    last_edited_by: "usr_c",
  });

  const { destination } = await createDestination(e, { type: "email", name: "Ops", to: ["ops@example.com"], createdBy: "usr_a" });
  expect(destination).toMatchObject({ createdBy: "usr_a", lastEditedBy: "usr_a" });
  expect(await updateDestination(e, destination.id, { version: 1, name: "Oncall", editedBy: "usr_b" })).toMatchObject({ lastEditedBy: "usr_b" });

  const heartbeat = await createHeartbeat(e, { name: "Nightly", intervalSeconds: 3600, createdBy: "usr_a" });
  expect(heartbeat).toMatchObject({ createdBy: "usr_a", lastEditedBy: "usr_a" });
  expect(await updateHeartbeat(e, heartbeat.id, { version: 1, graceSeconds: 60, editedBy: "usr_b" })).toMatchObject({ lastEditedBy: "usr_b" });
});

test("disabling a rule resolves its open incidents", async () => {
  const e = env();
  const r = await createRule(e, rule());
  const { incident } = await openIncident(e, { sourceKind: "rule", sourceId: r.id, title: r.name, groupKey: "", severity: "warning", at: 1, detail: "50 > 10" });
  await updateRule(e, r.id, { version: 1, threshold: 20 });
  expect(await getIncident(e, incident.id)).toMatchObject({ status: "open" });
  await updateRule(e, r.id, { version: 2, enabled: false });
  expect(await getIncident(e, incident.id)).toMatchObject({ status: "resolved", resolvedBy: "rule disabled" });
  expect((await listIncidentEvents(e, incident.id)).at(-1)).toMatchObject({ kind: "resolved", detail: "The rule was disabled." });
});

test("a rule is refused when one of its filters would be left out of the query", async () => {
  const e = env();
  const withFilter = (filter: Record<string, unknown>) => rule({ query: { ...query, filters: [filter] } });
  await expect(createRule(e, withFilter({ key: "$metadata.duration", type: "number", operation: "gt", value: "500ms" }))).rejects.toMatchObject({ statusCode: 400 });
  await expect(createRule(e, withFilter({ key: "$metadata.service", type: "string", operation: "eq" }))).rejects.toMatchObject({ statusCode: 400 });
  expect((await createRule(e, withFilter({ key: "$metadata.duration", type: "number", operation: "gt", value: "500" }))).query.filters).toHaveLength(1);
  expect((await createRule(e, withFilter({ key: "user.id", type: "string", operation: "exists" }))).query.filters).toHaveLength(1);
});
