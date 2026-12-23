import { Exception } from "@loglane/core";
import type { Timeframe } from "@loglane/telemetry/query";
import { assertWorkspaceId } from "./sql";

// One query reads at most 90 days. Retention is configurable, so this bounds the scan, not the data.
export const MAX_TIMEFRAME_DAYS = 90;
export const MAX_TIMEFRAME_MS = MAX_TIMEFRAME_DAYS * 24 * 60 * 60_000;

export function validateTimeframe(timeframe: Timeframe): void {
  const { from, to } = timeframe;
  if (!Number.isFinite(from) || !Number.isFinite(to) || from >= to) {
    throw new Exception("Telemetry timeframe must start before it ends", 400, { from, to });
  }
  if (to - from > MAX_TIMEFRAME_MS) {
    throw new Exception("Telemetry timeframe is longer than 90 days", 400, { from, to, maxMs: MAX_TIMEFRAME_MS });
  }
}

// Every engine entry point checks the workspace and the window before it builds any SQL.
export function validateScope(request: { workspaceId: string; timeframe: Timeframe }): void {
  assertWorkspaceId(request.workspaceId);
  validateTimeframe(request.timeframe);
}

export function clamp(value: number | undefined, fallback: number, max: number): number {
  if (value === undefined || !Number.isFinite(value)) return fallback;
  return Math.min(Math.max(1, Math.floor(value)), max);
}
