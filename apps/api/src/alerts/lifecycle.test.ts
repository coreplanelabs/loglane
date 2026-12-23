import { describe, expect, test } from "bun:test";
import {
  compare,
  type Evaluation,
  evaluateObservation,
  type HeartbeatView,
  type LifecyclePolicy,
  type OpenIncidentView,
  planHeartbeat,
  planLifecycle,
  QUIET_AFTER_RESOLVE_MS,
  type SeriesState,
} from "./lifecycle";

const MIN = 60_000;
const policy: LifecyclePolicy = { consecutiveBreaches: 2, consecutiveHealthy: 2, renotifyMinutes: 60 };
const breach: Evaluation = { status: "breached", value: 10, reason: "", fromNoData: false };
const healthy: Evaluation = { status: "healthy", value: 1, reason: "", fromNoData: false };
const skipped: Evaluation = { status: "skipped", value: null, reason: "", fromNoData: true };
const state = (b: number, h: number, quietSince: number | null = null): SeriesState => ({ consecutiveBreaches: b, consecutiveHealthy: h, quietSince });
const incident = (patch: Partial<OpenIncidentView> = {}): OpenIncidentView => ({ openedAt: 0, lastNotifiedAt: 0, acknowledged: false, ...patch });

describe("evaluateObservation", () => {
  test("every comparator", () => {
    expect([compare(5, "gt", 5), compare(5, "gte", 5), compare(4, "lt", 5), compare(5, "lte", 5), compare(5, "eq", 5), compare(5, "neq", 5)]).toEqual([
      false,
      true,
      true,
      true,
      true,
      false,
    ]);
  });

  test("a value is breached or healthy against the threshold", () => {
    const p = { comparator: "gt" as const, threshold: 5, noData: "skip" as const };
    expect(evaluateObservation(p, 6)).toMatchObject({ status: "breached", value: 6, fromNoData: false, reason: "6 > 5" });
    expect(evaluateObservation(p, 5)).toMatchObject({ status: "healthy", value: 5, reason: "5 is not > 5" });
  });

  test("no data: skip skips, zero reads 0, alert breaches", () => {
    expect(evaluateObservation({ comparator: "gt", threshold: 5, noData: "skip" }, null)).toMatchObject({ status: "skipped", value: null });
    expect(evaluateObservation({ comparator: "gt", threshold: 5, noData: "zero" }, null)).toMatchObject({ status: "healthy", value: 0, fromNoData: true });
    expect(evaluateObservation({ comparator: "lt", threshold: 1, noData: "zero" }, null)).toMatchObject({ status: "breached", value: 0 });
    expect(evaluateObservation({ comparator: "gt", threshold: 5, noData: "alert" }, null)).toMatchObject({ status: "breached", value: null, fromNoData: true });
    expect(evaluateObservation({ comparator: "gt", threshold: 5, noData: "skip" }, Number.NaN).status).toBe("skipped");
  });
});

describe("planLifecycle", () => {
  test("breaches count up and healthy ticks reset them; N breaches in a row open", () => {
    const first = planLifecycle({ policy, evaluation: breach, state: null, openIncident: null, now: 0 });
    expect(first).toMatchObject({ state: state(1, 0), transition: "none", notify: null });
    const reset = planLifecycle({ policy, evaluation: healthy, state: first.state, openIncident: null, now: MIN });
    expect(reset.state).toEqual(state(0, 1));
    const again = planLifecycle({ policy, evaluation: breach, state: reset.state, openIncident: null, now: 2 * MIN });
    expect(again.transition).toBe("none");
    const opened = planLifecycle({ policy, evaluation: breach, state: again.state, openIncident: null, now: 3 * MIN });
    expect(opened).toMatchObject({ state: state(2, 0), transition: "opened", notify: "opened" });
  });

  test("a skipped tick freezes the counters, with or without an incident", () => {
    expect(planLifecycle({ policy, evaluation: skipped, state: state(1, 0), openIncident: null, now: 0 })).toMatchObject({ state: state(1, 0), transition: "none" });
    expect(planLifecycle({ policy, evaluation: skipped, state: state(0, 1), openIncident: incident(), now: 0 })).toMatchObject({ state: state(0, 1), transition: "none" });
    // So a breach after a skip still counts as the second in a row.
    expect(planLifecycle({ policy, evaluation: breach, state: state(1, 0), openIncident: null, now: 0 }).transition).toBe("opened");
  });

  test("an open incident continues while breaching and resolves after M healthy ticks", () => {
    const open = incident({ openedAt: 0, lastNotifiedAt: 0 });
    expect(planLifecycle({ policy, evaluation: breach, state: state(2, 0), openIncident: open, now: MIN })).toMatchObject({ transition: "continued", notify: null });
    const one = planLifecycle({ policy, evaluation: healthy, state: state(3, 0), openIncident: open, now: 2 * MIN });
    expect(one).toMatchObject({ state: state(0, 1), transition: "none" });
    const two = planLifecycle({ policy, evaluation: healthy, state: one.state, openIncident: open, now: 3 * MIN });
    expect(two).toMatchObject({ transition: "resolved", notify: "resolved" });
  });

  test("a breach in between restarts the healthy count", () => {
    const open = incident();
    const p = planLifecycle({ policy, evaluation: breach, state: state(0, 1), openIncident: open, now: MIN });
    expect(p.state).toEqual(state(1, 0));
    expect(planLifecycle({ policy, evaluation: healthy, state: p.state, openIncident: open, now: 2 * MIN }).transition).toBe("none");
  });

  test("renotifies after the interval since the last notification, and not when off", () => {
    const open = incident({ openedAt: 0, lastNotifiedAt: 10 * MIN });
    expect(planLifecycle({ policy, evaluation: breach, state: state(5, 0), openIncident: open, now: 69 * MIN }).notify).toBeNull();
    expect(planLifecycle({ policy, evaluation: breach, state: state(5, 0), openIncident: open, now: 70 * MIN })).toMatchObject({ transition: "continued", notify: "renotified" });
    expect(planLifecycle({ policy: { ...policy, renotifyMinutes: 0 }, evaluation: breach, state: state(5, 0), openIncident: open, now: 999 * MIN }).notify).toBeNull();
    // Never notified (no destinations): the clock runs from the opening.
    expect(planLifecycle({ policy, evaluation: breach, state: state(5, 0), openIncident: incident({ lastNotifiedAt: null }), now: 60 * MIN }).notify).toBe("renotified");
  });

  test("an acknowledged incident does not renotify, but still resolves", () => {
    const acked = incident({ acknowledged: true, lastNotifiedAt: 0 });
    expect(planLifecycle({ policy, evaluation: breach, state: state(5, 0), openIncident: acked, now: 600 * MIN })).toMatchObject({ transition: "continued", notify: null });
    expect(planLifecycle({ policy, evaluation: healthy, state: state(0, 1), openIncident: acked, now: 601 * MIN }).notify).toBe("resolved");
  });

  test("after a manual resolve a still-breaching series stays quiet until a healthy tick", () => {
    const quiet = state(0, 0, 0);
    const held = planLifecycle({ policy, evaluation: breach, state: quiet, openIncident: null, now: MIN });
    expect(held).toMatchObject({ transition: "none", quiet: true });
    const held2 = planLifecycle({ policy, evaluation: breach, state: held.state, openIncident: null, now: 2 * MIN });
    expect(held2).toMatchObject({ transition: "none", quiet: true });
    const recovered = planLifecycle({ policy, evaluation: healthy, state: held2.state, openIncident: null, now: 3 * MIN });
    expect(recovered.state.quietSince).toBeNull();
    const b1 = planLifecycle({ policy, evaluation: breach, state: recovered.state, openIncident: null, now: 4 * MIN });
    expect(planLifecycle({ policy, evaluation: breach, state: b1.state, openIncident: null, now: 5 * MIN }).transition).toBe("opened");
  });

  test("the quiet period ends after 24 hours even if it never recovers", () => {
    const p = planLifecycle({ policy, evaluation: breach, state: state(5, 0, 0), openIncident: null, now: QUIET_AFTER_RESOLVE_MS });
    expect(p).toMatchObject({ transition: "opened", quiet: false });
    expect(p.state.quietSince).toBeNull();
  });

  test("no-data alert mode opens like a breach; zero mode resolves like a healthy value", () => {
    const noData = evaluateObservation({ comparator: "gt", threshold: 5, noData: "alert" }, null);
    expect(planLifecycle({ policy, evaluation: noData, state: state(1, 0), openIncident: null, now: 0 }).transition).toBe("opened");
    const zero = evaluateObservation({ comparator: "gt", threshold: 5, noData: "zero" }, null);
    expect(planLifecycle({ policy, evaluation: zero, state: state(0, 1), openIncident: incident(), now: 0 }).transition).toBe("resolved");
  });
});

describe("planHeartbeat", () => {
  const base: HeartbeatView = { status: "up", enabled: true, intervalSeconds: 60, graceSeconds: 30, lastPingAt: 0, createdAt: 0, quietSince: null };

  test("up within interval + grace stays up", () => {
    expect(planHeartbeat(base, false, 90_000)).toEqual({ markDown: false, clearQuiet: false, transition: "none" });
  });

  test("overdue goes down and opens an incident", () => {
    expect(planHeartbeat(base, false, 90_001)).toEqual({ markDown: true, clearQuiet: false, transition: "opened" });
    expect(planHeartbeat({ ...base, status: "down" }, true, 200_000)).toEqual({ markDown: false, clearQuiet: false, transition: "none" });
  });

  test("never pinged counts from creation", () => {
    const pending = { ...base, status: "pending" as const, lastPingAt: null, createdAt: 1_000 };
    expect(planHeartbeat(pending, false, 91_000).transition).toBe("none");
    expect(planHeartbeat(pending, false, 91_001)).toMatchObject({ markDown: true, transition: "opened" });
  });

  test("a fail ping (down while fresh) opens; pings resuming resolve", () => {
    expect(planHeartbeat({ ...base, status: "down" }, false, 10_000).transition).toBe("opened");
    expect(planHeartbeat({ ...base, status: "up", lastPingAt: 100_000 }, true, 110_000).transition).toBe("resolved");
  });

  test("a manual resolve while down holds off for 24 hours", () => {
    const quiet = { ...base, status: "down" as const, quietSince: 100_000 };
    expect(planHeartbeat(quiet, false, 200_000).transition).toBe("none");
    expect(planHeartbeat(quiet, false, 100_000 + QUIET_AFTER_RESOLVE_MS)).toMatchObject({ transition: "opened", clearQuiet: true });
  });

  test("a disabled monitor resolves what is open and does nothing else", () => {
    expect(planHeartbeat({ ...base, enabled: false }, true, 999_999).transition).toBe("resolved");
    expect(planHeartbeat({ ...base, enabled: false }, false, 999_999)).toEqual({ markDown: false, clearQuiet: false, transition: "none" });
  });
});
