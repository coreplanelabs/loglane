import { encodeExplorerQuery, sanitizeExplorerQuery } from "~/utils/telemetry/query";
import { tracePagePath } from "~/utils/telemetry/trace-waterfall";

// The links the side panels share and open: a span's own URL (its trace page with the span's panel open)
// and Explorer on the events of a trace or a span.

export function spanPagePath(span: { traceId: string; traceStartMs: number; spanId: string }): string {
  return `${tracePagePath(span)}&span=${encodeURIComponent(span.spanId)}`;
}

// A minute either side of the trace, so logs written just before or after its spans are in range.
export function traceEventsExplore(target: { traceId: string; startMs: number; endMs: number; spanId?: string }): { path: string; query: { q: string } } {
  const pad = 60_000;
  const query = sanitizeExplorerQuery({
    view: "events",
    range: { kind: "absolute", from: Math.floor(target.startMs - pad), to: Math.ceil(target.endMs + pad) },
    filters: [
      { key: "$metadata.traceId", type: "string", operation: "eq", value: target.traceId },
      ...(target.spanId ? [{ key: "$metadata.spanId", type: "string", operation: "eq", value: target.spanId }] : []),
    ],
  });
  return { path: "/explore", query: { q: encodeExplorerQuery(query) } };
}

// The address of a link copied from a panel.
export const absoluteUrl = (path: string, origin: string): string => new URL(path, origin).toString();

// The neighbours of an item in the list it was opened from, for a panel's back and forward buttons.
export function siblingIds<T>(items: readonly T[], id: string | null | undefined, idOf: (item: T) => string): { previous: string | null; next: string | null } {
  const index = id ? items.findIndex((item) => idOf(item) === id) : -1;
  if (index < 0) return { previous: null, next: null };
  const previous = items[index - 1];
  const next = items[index + 1];
  return { previous: previous === undefined ? null : idOf(previous), next: next === undefined ? null : idOf(next) };
}
