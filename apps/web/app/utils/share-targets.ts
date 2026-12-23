import type { ShownResults } from "~/composables/useResultsSnapshot";
import { encodeExplorerQuery, sanitizeExplorerQuery } from "~/utils/telemetry/query";
import type { InvocationRow, TelemetryTrace } from "~/utils/telemetry/results";
import { tracePagePath } from "~/utils/telemetry/trace-waterfall";

// What a Share window shares: the results on screen in Explorer, or one trace or request. A trace or a
// request also has a live link (its page, or Explorer on it) for members; a snapshot freezes its events.
type Range = { from: number; to: number };
export type ShareTarget =
  | { kind: "results"; results: ShownResults | null }
  | { kind: "trace"; traceId: string; range: Range; link: string; count: number }
  | { kind: "request"; requestId: string; range: Range; link: string; count: number };

// A minute either side, as the trace page reads spans, and never past now (the API refuses a future end).
const PAD_MS = 60_000;
export function eventsWindow(startMs: number, endMs: number, now = Date.now()): Range {
  return { from: Math.floor(startMs - PAD_MS), to: Math.min(Math.ceil(endMs + PAD_MS), now) };
}

export function traceShareTarget(trace: Pick<TelemetryTrace, "traceId" | "traceStartMs" | "traceEndMs" | "spans">, now = Date.now()): ShareTarget {
  return { kind: "trace", traceId: trace.traceId, range: eventsWindow(trace.traceStartMs, trace.traceEndMs, now), link: tracePagePath(trace), count: trace.spans };
}

// A request has no page of its own: its live link is Explorer's Requests view, on that request id.
export function requestExplorePath(requestId: string, range: Range): string {
  const query = sanitizeExplorerQuery({
    view: "invocations",
    range: { kind: "absolute", ...range },
    filters: [{ key: "$metadata.requestId", type: "string", operation: "eq", value: requestId }],
  });
  return `/explore?q=${encodeExplorerQuery(query)}`;
}

export function requestShareTarget(request: Pick<InvocationRow, "requestId" | "events" | "timestamp">, now = Date.now()): ShareTarget {
  const starts = request.events.map((event) => event.$metadata.startTime ?? event.timestamp);
  const ends = request.events.map((event) => (event.$metadata.startTime ?? event.timestamp) + (event.$metadata.duration ?? 0));
  const range = eventsWindow(Math.min(request.timestamp, ...starts), Math.max(request.timestamp, ...ends), now);
  return { kind: "request", requestId: request.requestId, range, link: requestExplorePath(request.requestId, range), count: request.events.length };
}
