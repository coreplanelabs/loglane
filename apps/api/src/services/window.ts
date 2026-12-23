import { Exception } from "@loglane/core";
import type { Timeframe } from "@loglane/telemetry/query";

export const DEFAULT_WINDOW_MS = 60 * 60_000;
const digits = (value: string | undefined) => (value !== undefined && /^\d+$/.test(value) ? Number(value) : undefined);

// The read-only views take the window the way the web pages keep it in their URL: `last=<ms>`, or
// `from=&to=` in epoch milliseconds. Nothing means the last hour.
export function parseWindow(query: { from?: string; to?: string; last?: string }, now: number): Timeframe {
  const last = digits(query.last);
  if (last !== undefined) {
    if (last <= 0) throw new Exception("`last` must be a positive number of milliseconds", 400, { last: query.last });
    return { from: now - last, to: now };
  }
  const from = digits(query.from);
  const to = digits(query.to);
  if (query.from !== undefined || query.to !== undefined) {
    if (from === undefined || to === undefined) throw new Exception("Give both `from` and `to` in epoch milliseconds, or `last`", 400, { from: query.from, to: query.to });
    return { from, to };
  }
  return { from: now - DEFAULT_WINDOW_MS, to: now };
}

// The service map is cached per minute: a window rounded down to whole minutes at both ends.
export function minuteWindow(timeframe: Timeframe): Timeframe {
  const round = (ms: number) => Math.floor(ms / 60_000) * 60_000;
  const from = round(timeframe.from);
  const to = Math.max(round(timeframe.to), from + 60_000);
  return { from, to };
}
