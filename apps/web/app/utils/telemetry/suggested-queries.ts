import type { ExplorerQuery, Filter, TimeRange } from "~/utils/telemetry/query";
import { defaultExplorerQuery } from "~/utils/telemetry/query";

// What a fresh Explorer page offers instead of running a query: a few starting points, each a whole query
// over the range the page opened on. Picking one runs it; the builder then holds it, ready to change. The first
// six are shown on the page; the rest, and every service's queries (query-catalog.ts), are in its modal.

export type SuggestedQuery = {
  id: string;
  title: string;
  description: string;
  /** The small drawing of what the result looks like. */
  sketch: "heatmap" | "ranked" | "spikes" | "table" | "patterns" | "waterfall" | "stacked" | "lines" | "common";
  query: (range: TimeRange) => ExplorerQuery;
};

const SPANS: Filter = { key: "$metadata.type", type: "string", operation: "eq", value: "span" };
// Requests: the spans that start work in a service (an incoming request, a consumed message).
const ENTRY: Filter = { key: "$span.kind", type: "string", operation: "in", value: "server,consumer" };
const ERRORS: Filter = { key: "$metadata.level", type: "string", operation: "eq", value: "error" };
// Calls a service makes to another: a database, an API, a queue.
const OUTGOING: Filter = { key: "$span.kind", type: "string", operation: "in", value: "client,producer" };
const DURATION = { key: "$metadata.duration", keyType: "number" } as const;
const by = (value: string) => ({ type: "string", value }) as const;

const base = (range: TimeRange, over: Partial<ExplorerQuery>): ExplorerQuery => ({ ...defaultExplorerQuery(), range, ...over });

export const SUGGESTED_QUERIES: SuggestedQuery[] = [
  {
    id: "latency-heatmap",
    title: "Request latency",
    description: "Every request's duration over time. Drag a box around the slow ones to see what they share.",
    sketch: "heatmap",
    query: (range) => base(range, { calculations: [{ operator: "heatmap", ...DURATION }], filters: [SPANS, ENTRY] }),
  },
  {
    id: "slowest-endpoints",
    title: "Slowest endpoints",
    description: "The ten endpoints with the highest p99 duration.",
    sketch: "ranked",
    query: (range) =>
      base(range, {
        calculations: [{ operator: "p99", ...DURATION }, { operator: "count" }],
        filters: [SPANS, ENTRY],
        groupBys: [by("$metadata.transactionName")],
        orderBy: { value: "p99($metadata.duration)", order: "desc" },
        limit: 10,
      }),
  },
  {
    id: "errors",
    title: "Errors by service",
    description: "Error-level events per service, over time.",
    sketch: "spikes",
    query: (range) => base(range, { filters: [ERRORS], groupBys: [by("$metadata.service")] }),
  },
  {
    id: "common-errors",
    title: "Most common errors",
    description: "The ten errors that happen most, with numbers and ids stripped so repeats of one error count together.",
    sketch: "common",
    query: (range) =>
      base(range, {
        filters: [{ key: "$metadata.errorTemplate", type: "string", operation: "exists" }],
        groupBys: [by("$metadata.errorTemplate")],
        orderBy: { value: "count", order: "desc" },
        limit: 10,
      }),
  },
  {
    id: "outgoing",
    title: "Slowest outgoing calls",
    description: "The p95 duration of the calls services make to databases, APIs and queues.",
    sketch: "lines",
    query: (range) =>
      base(range, {
        calculations: [{ operator: "p95", ...DURATION }],
        filters: [SPANS, OUTGOING],
        groupBys: [by("$metadata.spanName")],
        orderBy: { value: "p95($metadata.duration)", order: "desc" },
        limit: 10,
      }),
  },
  {
    id: "traces",
    title: "Latest traces",
    description: "The most recent traces. Open one to see its spans.",
    sketch: "waterfall",
    query: (range) => base(range, { view: "traces" }),
  },
  {
    id: "operations",
    title: "Performance by operation",
    description: "How often each span runs, and its median and p90 duration.",
    sketch: "table",
    query: (range) =>
      base(range, {
        calculations: [{ operator: "count" }, { operator: "median", ...DURATION }, { operator: "p90", ...DURATION }],
        filters: [SPANS],
        groupBys: [by("$metadata.spanName")],
        orderBy: { value: "count", order: "desc" },
        limit: 20,
      }),
  },
  {
    id: "status-codes",
    title: "Requests by status code",
    description: "How many requests ended in each status code, over time. A rise in 5xx stands out.",
    sketch: "stacked",
    query: (range) => base(range, { filters: [SPANS, ENTRY], groupBys: [{ type: "number", value: "$metadata.statusCode" }] }),
  },
  {
    id: "patterns",
    title: "Recurring log messages",
    description: "Log messages grouped into patterns, with how often each occurs.",
    sketch: "patterns",
    query: (range) => base(range, { view: "patterns" }),
  },
];
