import { eventFailed, type TelemetryEvent } from "./results";
import { type SpanIdentity, spanIdentity } from "./span-identity";
import { MAX_RANGE_MS } from "./query";

export interface WaterfallSpan {
  id: string;
  identity: SpanIdentity;
  service: string;
  depth: number;
  ancestors: string[];
  childCount: number;
  startMs: number;
  endMs: number;
  durationMs: number;
  offsetPercent: number;
  widthPercent: number;
  error: string | null;
  event: TelemetryEvent;
  logs: TelemetryEvent[];
}

export interface Waterfall {
  spans: WaterfallSpan[];
  startMs: number;
  endMs: number;
  durationMs: number;
}

export interface AxisTick {
  ms: number;
  percent: number;
}

const MIN_BAR_PERCENT = 0.4;

// Ingestion stores whole-millisecond timestamps but keeps the exact duration, so the end comes from
// the duration when there is one. Bars, labels and self time then agree on a sub-millisecond span.
function spanTimes(event: TelemetryEvent): { start: number; end: number } {
  const meta = event.$metadata;
  const start = meta.startTime ?? event.timestamp;
  const end = typeof meta.duration === "number" && Number.isFinite(meta.duration) ? start + meta.duration : (meta.endTime ?? start);
  return { start, end: Math.max(end, start) };
}

function spanError(event: TelemetryEvent): string | null {
  if (event.$metadata.error) return event.$metadata.error;
  return eventFailed(event) ? event.$metadata.message || "The span ended with an error" : null;
}

// Lays out one trace as the rows of a waterfall: each span after its parent, siblings in start order,
// with its bar placed as a share of the whole trace. A span whose parent is not in the result starts a
// tree of its own, so a partly ingested trace still shows every span it has.
export function buildWaterfall(events: TelemetryEvent[]): Waterfall {
  const spans = events.filter((event) => event.$metadata.type === "span" && event.$metadata.spanId);
  const logs = events.filter((event) => event.$metadata.type !== "span");
  if (!spans.length) return { spans: [], startMs: 0, endMs: 0, durationMs: 0 };

  const ids = new Set(spans.map((event) => event.$metadata.spanId));
  const children = new Map<string, TelemetryEvent[]>();
  const roots: TelemetryEvent[] = [];
  for (const event of spans) {
    const parent = event.$metadata.parentSpanId;
    if (parent && ids.has(parent) && parent !== event.$metadata.spanId) {
      const siblings = children.get(parent) ?? [];
      siblings.push(event);
      children.set(parent, siblings);
    } else {
      roots.push(event);
    }
  }
  const byStart = (a: TelemetryEvent, b: TelemetryEvent) => spanTimes(a).start - spanTimes(b).start;

  const times = spans.map(spanTimes);
  const startMs = Math.min(...times.map((time) => time.start));
  const endMs = Math.max(...times.map((time) => time.end));
  const durationMs = Math.max(endMs - startMs, 0);

  const logsBySpan = new Map<string, TelemetryEvent[]>();
  for (const log of logs) {
    const spanId = log.$metadata.spanId;
    if (!spanId) continue;
    logsBySpan.set(spanId, [...(logsBySpan.get(spanId) ?? []), log]);
  }

  const rows: WaterfallSpan[] = [];
  const seen = new Set<string>();
  function visit(event: TelemetryEvent, depth: number, ancestors: string[]): number {
    const id = event.$metadata.spanId as string;
    if (seen.has(id)) return 0;
    seen.add(id);
    const { start, end } = spanTimes(event);
    const row: WaterfallSpan = {
      id,
      identity: spanIdentity(event),
      service: event.$metadata.service ?? "",
      depth,
      ancestors,
      childCount: 0,
      startMs: start,
      endMs: end,
      durationMs: end - start,
      offsetPercent: durationMs ? ((start - startMs) / durationMs) * 100 : 0,
      widthPercent: durationMs ? Math.max(((end - start) / durationMs) * 100, MIN_BAR_PERCENT) : 100,
      error: spanError(event),
      event,
      logs: (logsBySpan.get(id) ?? []).sort((a, b) => a.timestamp - b.timestamp),
    };
    rows.push(row);
    let descendants = 0;
    for (const child of [...(children.get(id) ?? [])].sort(byStart)) descendants += 1 + visit(child, depth + 1, [...ancestors, id]);
    row.childCount = descendants;
    return descendants;
  }
  for (const root of roots.sort(byStart)) visit(root, 0, []);
  return { spans: rows, startMs, endMs, durationMs };
}

export function visibleSpans(spans: WaterfallSpan[], collapsed: ReadonlySet<string>): WaterfallSpan[] {
  return spans.filter((span) => !span.ancestors.some((id) => collapsed.has(id)));
}

export function axisTicks(durationMs: number, count = 5): AxisTick[] {
  return Array.from({ length: count }, (_, index) => {
    const share = index / (count - 1);
    return { ms: durationMs * share, percent: share * 100 };
  });
}

export interface SelfTime {
  ms: number;
  segments: { left: number; width: number }[];
}

// Self time is the part of a span that no direct child covers: the time the span spent on its own work.
export function selfTimes(waterfall: Waterfall): Map<string, SelfTime> {
  const percentOf = (ms: number) => (waterfall.durationMs ? ((ms - waterfall.startMs) / waterfall.durationMs) * 100 : 0);
  const childrenOf = new Map<string, WaterfallSpan[]>();
  for (const span of waterfall.spans) {
    const parent = span.ancestors.at(-1);
    if (parent !== undefined) childrenOf.set(parent, [...(childrenOf.get(parent) ?? []), span]);
  }
  const result = new Map<string, SelfTime>();
  for (const span of waterfall.spans) {
    const covered = (childrenOf.get(span.id) ?? [])
      .map((child) => ({ start: Math.max(child.startMs, span.startMs), end: Math.min(child.endMs, span.endMs) }))
      .filter((interval) => interval.end > interval.start)
      .sort((a, b) => a.start - b.start);
    const gaps: { start: number; end: number }[] = [];
    let cursor = span.startMs;
    for (const interval of covered) {
      if (interval.start > cursor) gaps.push({ start: cursor, end: interval.start });
      cursor = Math.max(cursor, interval.end);
    }
    if (span.endMs > cursor) gaps.push({ start: cursor, end: span.endMs });
    result.set(span.id, {
      ms: gaps.reduce((total, gap) => total + gap.end - gap.start, 0),
      segments: gaps.map((gap) => ({ left: percentOf(gap.start), width: percentOf(gap.end) - percentOf(gap.start) })),
    });
  }
  return result;
}

// A trace link carries the trace's start, so its page reads a small window around it. A link
// without one searches the longest range one query allows.
const LOOKUP_PADDING_MS = 10 * 60_000;

export function tracePagePath(trace: { traceId: string; traceStartMs: number }): string {
  return `/traces/${encodeURIComponent(trace.traceId)}?at=${Math.round(trace.traceStartMs)}`;
}

export interface TraceWindow {
  from: number;
  to: number;
}

export function traceLookupWindow(at: number | null, now: number): TraceWindow {
  if (at === null || !Number.isFinite(at) || at <= 0) return { from: now - MAX_RANGE_MS, to: now };
  return { from: at - LOOKUP_PADDING_MS, to: Math.min(at + LOOKUP_PADDING_MS, now) };
}

const EXTENT_PADDING_MS = 60_000;

// The widest window one query allows, from the trace's start onward: nothing narrower can show that a
// trace without its root span has no more spans.
export function fullTraceWindow(trace: { traceStartMs: number }, now: number): TraceWindow {
  const to = Math.min(now, trace.traceStartMs + MAX_RANGE_MS);
  return { from: to - MAX_RANGE_MS, to };
}

// A summary counts only the events inside the window it was read over, so a trace that runs past the
// window comes back short. With its root span, the summary's extent reaches the root's end, and the next
// window covers it. Without one, nothing says where the trace ends, so the next window is the full
// range. Null means the window already holds the whole trace.
export function widenTraceWindow(window: TraceWindow, trace: { traceStartMs: number; traceEndMs: number; rooted: boolean }, now: number): TraceWindow | null {
  const wanted = trace.rooted ? { from: trace.traceStartMs - EXTENT_PADDING_MS, to: Math.min(trace.traceEndMs + EXTENT_PADDING_MS, now) } : fullTraceWindow(trace, now);
  const to = Math.max(window.to, wanted.to);
  const from = Math.max(Math.min(window.from, wanted.from), to - MAX_RANGE_MS);
  return from < window.from || to > window.to ? { from, to } : null;
}
