import { rangeFromRouteQuery, rangeToRouteQuery } from "./dashboards";
import { INGESTION_WINDOWS, type IngestionWindow } from "./api-types";
import { MAX_QUERY_DAYS, type TimeRange } from "./telemetry/query";

// The time range follows the user from page to page: the last range picked on any page is the range every
// other page opens on, unless its URL carries one of its own (a shared link), which then wins. These are the
// pure parts of that: reading the stored range back, holding it inside a page's limit, and merging it with
// a page's URL.

const DAY = 86_400_000;
const RANGE_KEYS = ["last", "from", "to"] as const;

const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

// localStorage holds whatever an older build, or a hand edit, left there, so anything but a well-formed range reads as none.
export function parseStoredRange(raw: string | null | undefined): TimeRange | null {
  if (!raw) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof value !== "object" || value === null) return null;
  const record = value as Record<string, unknown>;
  if (record.kind === "relative" && finite(record.ms) && record.ms > 0) return { kind: "relative", ms: record.ms };
  if (record.kind === "absolute" && finite(record.from) && finite(record.to) && record.from < record.to) return { kind: "absolute", from: record.from, to: record.to };
  return null;
}

// A range longer than the page reads keeps its end: the last N days of a relative range, the N days up to an absolute range's end.
export function clampRange(range: TimeRange, maxDays: number = MAX_QUERY_DAYS): TimeRange {
  const max = maxDays * DAY;
  if (range.kind === "relative") return range.ms > max ? { kind: "relative", ms: max } : range;
  return range.to - range.from > max ? { kind: "absolute", from: range.to - max, to: range.to } : range;
}

export function sameRange(a: TimeRange | null | undefined, b: TimeRange | null | undefined): boolean {
  if (!a || !b) return a === b;
  if (a.kind === "relative" && b.kind === "relative") return a.ms === b.ms;
  if (a.kind === "absolute" && b.kind === "absolute") return a.from === b.from && a.to === b.to;
  return false;
}

// The range a page's URL carries (`last=` or `from=&to=`), or null when it carries none.
export function routeRange(query: Record<string, unknown>): TimeRange | null {
  const none: TimeRange = { kind: "relative", ms: -1 };
  const range = rangeFromRouteQuery(query, none);
  return range === none ? null : range;
}

// What a page shows: its URL's range, else the range picked last on any page, else its own default; held to its limit.
export function pageRange(query: Record<string, unknown>, global: TimeRange | null, fallback: TimeRange, maxDays?: number): TimeRange {
  return clampRange(routeRange(query) ?? global ?? fallback, maxDays);
}

// The page's query with `range` written in place of any range it held; `drop` names keys a new range resets (a list's page).
export function withRouteRange(query: Record<string, unknown>, range: TimeRange, drop: readonly string[] = []): Record<string, string | string[]> {
  const next: Record<string, string | string[]> = {};
  for (const [key, value] of Object.entries(query)) {
    if ((RANGE_KEYS as readonly string[]).includes(key) || drop.includes(key)) continue;
    if (typeof value === "string" && value !== "") next[key] = value;
    else if (Array.isArray(value)) {
      const values = value.filter((item): item is string => typeof item === "string");
      if (values.length > 0) next[key] = values;
    }
  }
  return { ...next, ...rangeToRouteQuery(range) };
}

// ---------- Health: preset windows of whole days, or a dragged span ----------

export type IngestionChoice = { window: IngestionWindow; custom: null } | { window: null; custom: { from: number; to: number } };

const WINDOW_MS: Record<IngestionWindow, number> = { "1d": DAY, "7d": 7 * DAY, "30d": 30 * DAY, "90d": 90 * DAY };
const HEALTH_MAX_MS = WINDOW_MS["90d"];

// Health reads whole days, so a shorter relative range opens on the smallest window that covers it; an absolute range is a span.
export function ingestionChoiceFor(range: TimeRange): IngestionChoice {
  if (range.kind === "absolute") return { window: null, custom: { from: Math.max(range.from, range.to - HEALTH_MAX_MS), to: range.to } };
  const window = INGESTION_WINDOWS.find((candidate) => WINDOW_MS[candidate] >= range.ms) ?? "90d";
  return { window, custom: null };
}

export function rangeForIngestion(window: IngestionWindow, custom: { from: number; to: number } | null): TimeRange {
  return custom ? { kind: "absolute", from: custom.from, to: custom.to } : { kind: "relative", ms: WINDOW_MS[window] };
}

// ---------- Explorer ----------

// A fresh Explorer page (no query in its URL) starts on the range picked last; any query in the URL keeps its own range.
export function exploreStartRange<T extends { range: TimeRange }>(query: T, hasUrlQuery: boolean, global: TimeRange | null, maxDays?: number): T {
  if (hasUrlQuery || !global) return query;
  return { ...query, range: clampRange(global, maxDays) };
}
