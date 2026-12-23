import type { LocationQuery, LocationQueryRaw } from "vue-router";
import type { TelemetryEvent, TelemetryTrace } from "~/utils/telemetry/results";
import { tracePagePath } from "~/utils/telemetry/trace-waterfall";

// What the app-wide trace panel shows: a trace by its id, a time near it (so the lookup reads a small
// window instead of the whole retention), the span to select, and the summary when the caller already
// has it (a row of the traces list), which skips the lookup.
export interface TraceTarget {
  traceId: string;
  at: number | null;
  spanId: string | null;
  trace: TelemetryTrace | null;
}

// How callers name a trace: its id alone, a listed trace, or an id with a time and a span.
export type TraceRef = string | TelemetryTrace | { traceId: string; at?: number | null; spanId?: string | null };

const isSummary = (value: object): value is TelemetryTrace => "traceStartMs" in value && "traceEndMs" in value;
const validTime = (value: number | null | undefined) => (typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null);

export function toTraceTarget(ref: TraceRef, spanId: string | null = null): TraceTarget {
  if (typeof ref === "string") return { traceId: ref, at: null, spanId, trace: null };
  if (isSummary(ref)) return { traceId: ref.traceId, at: validTime(ref.traceStartMs), spanId, trace: ref };
  return { traceId: ref.traceId, at: validTime(ref.at), spanId: ref.spanId ?? spanId, trace: null };
}

// The open trace in the page's URL, so a reload or a copied address opens it again: `trace`, `traceAt`
// and `traceSpan` beside whatever the page keeps there.
export const TRACE_QUERY_KEYS = { id: "trace", at: "traceAt", span: "traceSpan" } as const;

export function traceTargetFromQuery(query: LocationQuery): TraceTarget | null {
  const id = query[TRACE_QUERY_KEYS.id];
  if (typeof id !== "string" || !id) return null;
  const at = query[TRACE_QUERY_KEYS.at];
  const span = query[TRACE_QUERY_KEYS.span];
  return { traceId: id, at: validTime(typeof at === "string" ? Number(at) : null), spanId: typeof span === "string" && span ? span : null, trace: null };
}

export function withTraceQuery(query: LocationQuery, target: TraceTarget | null): LocationQueryRaw {
  const at = target ? (target.trace?.traceStartMs ?? target.at) : null;
  return {
    ...query,
    [TRACE_QUERY_KEYS.id]: target?.traceId || undefined,
    [TRACE_QUERY_KEYS.at]: at ? String(Math.round(at)) : undefined,
    [TRACE_QUERY_KEYS.span]: target?.spanId || undefined,
  };
}

// The trace an event belongs to, on the event's span (a log's span, or the span itself), near its time.
export function eventTraceRef(event: TelemetryEvent): { traceId: string; at: number; spanId: string | null } | null {
  const traceId = event.$metadata.traceId;
  if (!traceId) return null;
  return { traceId, at: event.$metadata.startTime ?? event.timestamp, spanId: event.$metadata.spanId ?? null };
}

// The full page of a trace, for links whose cmd-click opens it in a new tab.
export function traceRefPath(ref: { traceId: string; at?: number | null; spanId?: string | null }): string {
  const base = ref.at ? tracePagePath({ traceId: ref.traceId, traceStartMs: ref.at }) : `/traces/${encodeURIComponent(ref.traceId)}`;
  return ref.spanId ? `${base}${base.includes("?") ? "&" : "?"}span=${encodeURIComponent(ref.spanId)}` : base;
}
