import { heartbeatDeadline, QUIET_AFTER_RESOLVE_MS } from "@loglane/durable-alerts/operations/alert";
import type { AlertComparator, NoDataMode } from "@loglane/durable-workspaces/operations/alerts";

// The pure part of alerting: what one observation means for a rule, and what the series' counters and
// incident do next. The scheduler owns time, storage and delivery; these functions own the decisions.

// Shared with the alert's object, which schedules itself on the same deadline and quiet period.
export { heartbeatDeadline, QUIET_AFTER_RESOLVE_MS };

export type EvaluationStatus = "breached" | "healthy" | "skipped";

export interface Evaluation {
  status: EvaluationStatus;
  // The value compared, after no-data handling: null when there was none.
  value: number | null;
  reason: string;
  fromNoData: boolean;
}

export function compare(value: number, comparator: AlertComparator, threshold: number): boolean {
  switch (comparator) {
    case "gt":
      return value > threshold;
    case "gte":
      return value >= threshold;
    case "lt":
      return value < threshold;
    case "lte":
      return value <= threshold;
    case "eq":
      return value === threshold;
    case "neq":
      return value !== threshold;
  }
}

export const COMPARATOR_SYMBOLS: Record<AlertComparator, string> = { gt: ">", gte: "≥", lt: "<", lte: "≤", eq: "=", neq: "≠" };

const formatNumber = (value: number) => (Number.isInteger(value) ? String(value) : value.toPrecision(4).replace(/\.?0+$/, ""));

// `value` is null when the window had no data for the series.
export function evaluateObservation(policy: { comparator: AlertComparator; threshold: number; noData: NoDataMode }, value: number | null): Evaluation {
  const symbol = COMPARATOR_SYMBOLS[policy.comparator];
  if (value === null || !Number.isFinite(value)) {
    if (policy.noData === "skip") return { status: "skipped", value: null, reason: "No data in the window.", fromNoData: true };
    if (policy.noData === "alert") return { status: "breached", value: null, reason: "No data in the window.", fromNoData: true };
    const breached = compare(0, policy.comparator, policy.threshold);
    return {
      status: breached ? "breached" : "healthy",
      value: 0,
      reason: `No data, read as 0, which is ${breached ? "" : "not "}${symbol} ${formatNumber(policy.threshold)}.`,
      fromNoData: true,
    };
  }
  const breached = compare(value, policy.comparator, policy.threshold);
  return {
    status: breached ? "breached" : "healthy",
    value,
    reason: breached ? `${formatNumber(value)} ${symbol} ${formatNumber(policy.threshold)}` : `${formatNumber(value)} is not ${symbol} ${formatNumber(policy.threshold)}`,
    fromNoData: false,
  };
}

export interface LifecyclePolicy {
  consecutiveBreaches: number;
  consecutiveHealthy: number;
  // 0 turns reminders off.
  renotifyMinutes: number;
}

export interface SeriesState {
  consecutiveBreaches: number;
  consecutiveHealthy: number;
  quietSince: number | null;
}

export interface OpenIncidentView {
  openedAt: number;
  lastNotifiedAt: number | null;
  acknowledged: boolean;
}

export type Transition = "none" | "opened" | "continued" | "resolved";
export type Notification = "opened" | "renotified" | "resolved" | null;

export interface LifecyclePlan {
  state: SeriesState;
  transition: Transition;
  notify: Notification;
  // True while a manual resolve keeps a still-breaching series from reopening.
  quiet: boolean;
}

export const EMPTY_STATE: SeriesState = { consecutiveBreaches: 0, consecutiveHealthy: 0, quietSince: null };

export function planLifecycle(input: {
  policy: LifecyclePolicy;
  evaluation: Evaluation;
  state: SeriesState | null;
  openIncident: OpenIncidentView | null;
  now: number;
}): LifecyclePlan {
  const { policy, evaluation, openIncident, now } = input;
  const previous = input.state ?? EMPTY_STATE;

  // A skipped tick (no data, read as nothing) changes nothing: the counters freeze where they were.
  if (evaluation.status === "skipped") return { state: previous, transition: "none", notify: null, quiet: previous.quietSince !== null };

  const breached = evaluation.status === "breached";
  let state: SeriesState = breached
    ? { consecutiveBreaches: previous.consecutiveBreaches + 1, consecutiveHealthy: 0, quietSince: previous.quietSince }
    : { consecutiveBreaches: 0, consecutiveHealthy: previous.consecutiveHealthy + 1, quietSince: null };

  if (openIncident === null) {
    if (state.quietSince !== null) {
      // Someone resolved it by hand while it still breached: stay quiet until a healthy tick, at most a day.
      if (now - state.quietSince < QUIET_AFTER_RESOLVE_MS) return { state, transition: "none", notify: null, quiet: true };
      state = { ...state, quietSince: null };
    }
    if (breached && state.consecutiveBreaches >= policy.consecutiveBreaches) return { state, transition: "opened", notify: "opened", quiet: false };
    return { state, transition: "none", notify: null, quiet: false };
  }

  if (!breached) {
    if (state.consecutiveHealthy >= policy.consecutiveHealthy) return { state, transition: "resolved", notify: "resolved", quiet: false };
    return { state, transition: "none", notify: null, quiet: false };
  }

  // Still breaching: remind, unless reminders are off or someone has acknowledged it.
  const due = policy.renotifyMinutes > 0 && !openIncident.acknowledged && now >= (openIncident.lastNotifiedAt ?? openIncident.openedAt) + policy.renotifyMinutes * 60_000;
  return { state, transition: "continued", notify: due ? "renotified" : null, quiet: false };
}

// ---------- heartbeats ----------

export interface HeartbeatView {
  status: "pending" | "up" | "down";
  enabled: boolean;
  intervalSeconds: number;
  graceSeconds: number;
  lastPingAt: number | null;
  createdAt: number;
  quietSince: number | null;
}

export interface HeartbeatPlan {
  // The status to store, when it changes.
  markDown: boolean;
  clearQuiet: boolean;
  transition: "none" | "opened" | "resolved";
}

export function planHeartbeat(monitor: HeartbeatView, hasOpenIncident: boolean, now: number): HeartbeatPlan {
  if (!monitor.enabled) return { markDown: false, clearQuiet: false, transition: hasOpenIncident ? "resolved" : "none" };
  const overdue = now > heartbeatDeadline(monitor);
  const markDown = overdue && monitor.status !== "down";
  const down = markDown || monitor.status === "down";
  if (down) {
    if (hasOpenIncident) return { markDown, clearQuiet: false, transition: "none" };
    const quiet = monitor.quietSince !== null && now - monitor.quietSince < QUIET_AFTER_RESOLVE_MS;
    if (quiet) return { markDown, clearQuiet: false, transition: "none" };
    return { markDown, clearQuiet: monitor.quietSince !== null, transition: "opened" };
  }
  return { markDown: false, clearQuiet: false, transition: hasOpenIncident && monitor.status === "up" ? "resolved" : "none" };
}
