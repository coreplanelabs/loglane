import { STATUS_TONE, type StatusMeta } from "./status-text";
import { AlertCircleIcon, CircleCheckIcon, CircleIcon, CircleXIcon, InfoIcon } from "~/utils/icons";

export type LogLevelKey = "error" | "fatal" | "critical" | "warn" | "warning" | "info" | "debug" | "trace" | "log";

export const LOG_LEVEL_META: Record<LogLevelKey, StatusMeta> = {
  error: { label: "Error", hint: "The event reports an error.", icon: CircleXIcon, class: STATUS_TONE.error },
  fatal: { label: "Fatal", hint: "The event reports an error that stopped the process.", icon: CircleXIcon, class: STATUS_TONE.error },
  critical: { label: "Critical", hint: "The event reports an error that needs attention now.", icon: CircleXIcon, class: STATUS_TONE.error },
  warn: { label: "Warn", hint: "The event reports a condition to watch. Nothing failed.", icon: AlertCircleIcon, class: STATUS_TONE.warning },
  warning: { label: "Warning", hint: "The event reports a condition to watch. Nothing failed.", icon: AlertCircleIcon, class: STATUS_TONE.warning },
  info: { label: "Info", hint: "The event reports normal operation.", icon: InfoIcon, class: STATUS_TONE.info },
  debug: { label: "Debug", hint: "The event is diagnostic detail for developers.", icon: CircleIcon, class: STATUS_TONE.muted },
  trace: { label: "Trace", hint: "The event is the most detailed diagnostic output.", icon: CircleIcon, class: STATUS_TONE.muted },
  log: { label: "Log", hint: "The event is a plain console log line with no level.", icon: CircleIcon, class: STATUS_TONE.muted },
};

export type LogOutcomeKey = "ok" | "success" | "succeeded" | "error" | "failed" | "exception";

export const LOG_OUTCOME_META: Record<LogOutcomeKey, StatusMeta> = {
  ok: { label: "OK", hint: "The request completed normally.", icon: CircleCheckIcon, class: STATUS_TONE.success },
  success: { label: "Success", hint: "The request completed normally.", icon: CircleCheckIcon, class: STATUS_TONE.success },
  succeeded: { label: "Succeeded", hint: "The request completed normally.", icon: CircleCheckIcon, class: STATUS_TONE.success },
  error: { label: "Error", hint: "The request ended with an error.", icon: CircleXIcon, class: STATUS_TONE.error },
  failed: { label: "Failed", hint: "The request ended with an error.", icon: CircleXIcon, class: STATUS_TONE.error },
  exception: { label: "Exception", hint: "The request ended with an unhandled exception.", icon: CircleXIcon, class: STATUS_TONE.error },
};

// Log fields are classified by path name, so a "level" or "result" field can hold a request id, an
// array or an object. Only a string the map knows is a state; anything else stays the raw value.
export function logLevelMeta(value: unknown): StatusMeta | null {
  if (typeof value !== "string") return null;
  return LOG_LEVEL_META[value.toLowerCase() as LogLevelKey] ?? null;
}

export function logOutcomeMeta(value: unknown): StatusMeta | null {
  if (typeof value !== "string") return null;
  return LOG_OUTCOME_META[value.toLowerCase() as LogOutcomeKey] ?? null;
}

export function logFieldStatusMeta(type: string, value: unknown): StatusMeta | null {
  if (type === "level") return logLevelMeta(value);
  if (type === "outcome") return logOutcomeMeta(value);
  return null;
}
