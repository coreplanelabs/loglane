import { expect, test } from "bun:test";
import type { AlertRuleDefinition, HeartbeatDefinition } from "@loglane/durable-workspaces/operations/alerts";
import { testAlertDb } from "../test/db";
import { fakeAlertNamespace } from "../test/fake-namespace";
import { getAlertStub } from "../stub";
import {
  type AlertRuleState,
  configure,
  getState,
  heartbeatDeadline,
  ping,
  QUIET_AFTER_RESOLVE_MS,
  recordEvaluation,
  saveRuleStates,
  setOpenIncident,
  setQuiet,
  syncOpenIncidents,
  timingFor,
} from "./alert";

const ws = "ws_00000000000000000000000000000001";
const rule = (patch: Partial<AlertRuleDefinition> = {}): AlertRuleDefinition => ({
  id: "alr_1",
  name: "Errors",
  enabled: true,
  disabledAt: null,
  severity: "warning",
  query: {
    view: "calculations",
    calculations: [{ operator: "count" }],
    groupBys: [],
    filters: [],
    range: { kind: "relative", ms: 3_600_000 },
  } as unknown as AlertRuleDefinition["query"],
  comparator: "gt",
  threshold: 10,
  windowMinutes: 5,
  evaluationIntervalMinutes: 5,
  consecutiveBreaches: 2,
  consecutiveHealthy: 2,
  noData: "skip",
  renotifyMinutes: 60,
  destinationIds: [],
  createdBy: "usr_1",
  lastEditedBy: "usr_1",
  createdAt: 1_000,
  updatedAt: 1_000,
  version: 1,
  ...patch,
});
const heartbeat = (patch: Partial<HeartbeatDefinition> = {}): HeartbeatDefinition => ({
  id: "hb_1",
  name: "Backup",
  token: "hb_token",
  enabled: true,
  disabledAt: null,
  intervalSeconds: 3600,
  graceSeconds: 60,
  destinationIds: [],
  createdBy: "usr_1",
  lastEditedBy: "usr_1",
  createdAt: 1_000,
  updatedAt: 1_000,
  version: 1,
  ...patch,
});
const state = (groupKey: string, patch: Partial<AlertRuleState> = {}): AlertRuleState => ({
  ruleId: "alr_1",
  groupKey,
  groupLabel: null,
  consecutiveBreaches: 3,
  consecutiveHealthy: 0,
  lastStatus: "breached",
  lastValue: 50,
  lastEvaluatedAt: 1,
  lastSeenAt: 1,
  quietSince: null,
  ...patch,
});

test("a rule runs every evaluation interval, once straight away when new, and not at all when disabled", async () => {
  const db = testAlertDb();
  const first = await configure(db, { kind: "rule", workspaceId: ws, rule: rule() }, 2_000);
  expect(first.timing).toEqual({ every: 300, now: true });
  expect(first.state).toMatchObject({ kind: "rule", workspaceId: ws, rule: { id: "alr_1", lastEvaluatedAt: null, lastError: null }, states: [] });
  await recordEvaluation(db, { at: 3_000, error: "boom" });
  // A rename does not run it again; a disabled rule has no schedule.
  expect((await configure(db, { kind: "rule", workspaceId: ws, rule: rule({ name: "Renamed" }) }, 4_000)).timing).toEqual({ every: 300, now: false });
  expect((await configure(db, { kind: "rule", workspaceId: ws, rule: rule({ enabled: false }) }, 5_000)).timing).toEqual({ now: false });
  expect((await configure(db, { kind: "rule", workspaceId: ws, rule: rule() }, 6_000)).timing).toEqual({ every: 300, now: true });
  expect(await getState(db)).toMatchObject({ rule: { lastEvaluatedAt: 3_000, lastError: "boom" } });
});

test("a rule keeps its series' counters until its query changes", async () => {
  const db = testAlertDb();
  await configure(db, { kind: "rule", workspaceId: ws, rule: rule() }, 1);
  await saveRuleStates(db, [state(""), state("x")], []);
  await saveRuleStates(db, [state("", { consecutiveBreaches: 4 })], ["x"]);
  expect((await getState(db))?.kind === "rule" && (await getState(db))).toMatchObject({ states: [{ groupKey: "", consecutiveBreaches: 4 }] });
  await configure(db, { kind: "rule", workspaceId: ws, rule: rule({ threshold: 99 }) }, 2);
  expect(await getState(db)).toMatchObject({ states: [{ groupKey: "" }] });
  const changed = await configure(
    db,
    {
      kind: "rule",
      workspaceId: ws,
      rule: rule({ windowMinutes: 10, query: { ...rule().query, groupBys: [{ type: "string", value: "service" }] } as AlertRuleDefinition["query"] }),
    },
    3,
  );
  expect(changed.timing.now).toBe(true);
  expect(await getState(db)).toMatchObject({ states: [] });
});

test("a manual resolve quiets only a series that still breaches", async () => {
  const db = testAlertDb();
  await configure(db, { kind: "rule", workspaceId: ws, rule: rule() }, 1);
  await saveRuleStates(db, [state("a"), state("b", { lastStatus: "healthy", consecutiveBreaches: 0 })], []);
  await setQuiet(db, "a", 500);
  await setQuiet(db, "b", 500);
  const current = await getState(db);
  const states = current?.kind === "rule" ? current.states : [];
  expect(states.find((s) => s.groupKey === "a")).toMatchObject({ quietSince: 500, consecutiveBreaches: 0 });
  expect(states.find((s) => s.groupKey === "b")).toMatchObject({ quietSince: null });
});

test("one object belongs to one alert", async () => {
  const db = testAlertDb();
  await configure(db, { kind: "rule", workspaceId: ws, rule: rule() }, 1);
  await expect(configure(db, { kind: "rule", workspaceId: ws, rule: rule({ id: "alr_2" }) }, 2)).rejects.toThrow();
});

test("a heartbeat waits for its deadline, goes up and down on pings, and queues an evaluation when that matters", async () => {
  const db = testAlertDb();
  const { state: created, timing } = await configure(db, { kind: "heartbeat", workspaceId: ws, heartbeat: heartbeat() }, 2_000);
  expect(created).toMatchObject({ heartbeat: { status: "pending", lastPingAt: null } });
  expect(timing).toEqual({ at: 1_000 + 3_660_000 + 1000, now: false });

  const up = await ping(db, { fail: false, at: 10_000 });
  expect(up).toMatchObject({ heartbeat: { status: "up", lastPingAt: 10_000 }, evaluate: false });
  const down = await ping(db, { fail: true, at: 20_000 });
  expect(down).toMatchObject({ heartbeat: { status: "down", lastFailAt: 20_000 }, evaluate: true });
  // Back up after being down: the open incident resolves.
  expect((await ping(db, { fail: false, at: 30_000 }))?.evaluate).toBe(true);
  const current = await getState(db);
  if (current?.kind !== "heartbeat") throw new Error("not a heartbeat");
  expect(heartbeatDeadline(current.heartbeat)).toBe(30_000 + 3_660_000);
  expect(timingFor(current)).toEqual({ at: 30_000 + 3_660_000 + 1000, now: false });
});

test("a down heartbeat waits only for a manual resolve's quiet period, and a disabled one takes no pings", async () => {
  const db = testAlertDb();
  await configure(db, { kind: "heartbeat", workspaceId: ws, heartbeat: heartbeat() }, 1);
  await ping(db, { fail: true, at: 5 });
  let current = await getState(db);
  if (current?.kind !== "heartbeat") throw new Error("not a heartbeat");
  expect(timingFor(current)).toEqual({ now: false });
  await setQuiet(db, "", 100);
  current = await getState(db);
  if (current?.kind !== "heartbeat") throw new Error("not a heartbeat");
  expect(timingFor(current)).toEqual({ at: 100 + QUIET_AFTER_RESOLVE_MS + 1000, now: false });

  // Turning it off runs it once, so its open incident resolves.
  expect((await configure(db, { kind: "heartbeat", workspaceId: ws, heartbeat: heartbeat({ enabled: false }) }, 200)).timing).toEqual({ now: true });
  expect(await ping(db, { fail: false, at: 300 })).toBeNull();
});

test("the fake namespace records the schedule and the queued evaluations per alert", async () => {
  const namespace = fakeAlertNamespace();
  const env = { DurableAlert: namespace as unknown as DurableObjectNamespace<import("../do").DurableAlert> };
  await getAlertStub(env, ws, "alr_1").configure({ kind: "rule", workspaceId: ws, rule: rule() });
  await getAlertStub(env, ws, "hb_1").configure({ kind: "heartbeat", workspaceId: ws, heartbeat: heartbeat() });
  expect(namespace.ticks.map((tick) => [tick.alertId, tick.kind])).toEqual([["alr_1", "rule"]]);
  expect(namespace.objects.get(`${ws}:hb_1`)?.timing).toMatchObject({ now: false });
  expect(await getAlertStub(env, ws, "hb_1").ping({ fail: true, at: 5 })).toMatchObject({ status: "down" });
  expect(namespace.ticks.at(-1)).toMatchObject({ alertId: "hb_1", kind: "heartbeat", workspaceId: ws });
  await getAlertStub(env, ws, "hb_1").remove();
  expect(await getAlertStub(env, ws, "hb_1").getState()).toBeNull();
  expect(await getAlertStub(env, "ws_other", "alr_1").getState()).toBeNull();
});

test("a rule mirrors its open incidents by group", async () => {
  const db = testAlertDb();
  await configure(db, { kind: "rule", workspaceId: ws, rule: rule() }, 1);
  await setOpenIncident(db, "a", "inc_1");
  await setOpenIncident(db, "b", "inc_2");
  await setOpenIncident(db, "a", null);
  expect(await getState(db)).toMatchObject({ openIncidents: { b: "inc_2" } });
  await syncOpenIncidents(db, {});
  expect(await getState(db)).toMatchObject({ openIncidents: {} });
});

test("turning a rule off forgets its counters and open incidents", async () => {
  const db = testAlertDb();
  await configure(db, { kind: "rule", workspaceId: ws, rule: rule() }, 1);
  await setOpenIncident(db, "a", "inc_1");
  const { state } = await configure(db, { kind: "rule", workspaceId: ws, rule: rule({ enabled: false }) }, 2);
  expect(state).toMatchObject({ openIncidents: {}, states: [] });
});

test("a heartbeat turned back on waits for a ping from then on, whatever it was before", async () => {
  const db = testAlertDb();
  await configure(db, { kind: "heartbeat", workspaceId: ws, heartbeat: heartbeat() }, 1);
  await ping(db, { fail: true, at: 5_000 });
  await configure(db, { kind: "heartbeat", workspaceId: ws, heartbeat: heartbeat({ enabled: false }) }, 6_000);
  const on = await configure(db, { kind: "heartbeat", workspaceId: ws, heartbeat: heartbeat() }, 90_000_000);
  expect(on.state).toMatchObject({ heartbeat: { status: "pending", lastFailAt: null, quietSince: null } });
  expect(on.timing).toEqual({ at: 90_000_000 + 3_660_000 + 1000, now: false });
  // A later edit does not move the deadline.
  const edited = await configure(db, { kind: "heartbeat", workspaceId: ws, heartbeat: heartbeat({ name: "Renamed" }) }, 91_000_000);
  expect(edited.timing).toEqual(on.timing);
});
