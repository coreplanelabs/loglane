import type { LogoName } from "@loglane/logos";
import type { Calculation, ExplorerQuery, Filter, GroupBy, TimeRange, ValueType } from "~/utils/telemetry/query";
import { calculationAlias, defaultExplorerQuery } from "~/utils/telemetry/query";
import type { SuggestedQuery } from "~/utils/telemetry/suggested-queries";

// The pieces every catalog query is built from: filters, calculations, the query a spec becomes, and the shared
// shapes (an SQL database, a cache, a queue, a model provider, an outside API…) asked of many services.
//
// Each is written against the OpenTelemetry semantic conventions (opentelemetry.io/docs/specs/semconv, the
// semantic-conventions-genai repository for AI and MCP) and checked against what the instrumentations emit.
// The conventions renamed many attributes, and SDKs emit both generations, so where Loglane already coalesces the
// old and new names, the query reads the coalesced key: `$span.system` (db.system.name, db.system,
// messaging.system.name, messaging.system, rpc.system.name, rpc.system), `$span.kind`, `$span.route`, `$span.method`,
// `$span.target` and `$metadata.statusCode`. Elsewhere it reads the current name, the one current JS
// instrumentations, Prisma, Cloudflare and Java 3 emit; a system value that was renamed is matched under both.
// Resource and instrumentation-scope attributes are on every span too: `cloud.platform`, `telemetry.sdk.language`,
// `scope.name`.

// The headings of the services list, in its order.
export const CATALOG_GROUPS = [
  "Overview",
  "HTTP and APIs",
  "Databases",
  "Caches",
  "Search and vector databases",
  "Queues and jobs",
  "AWS",
  "Google Cloud",
  "Azure",
  "Cloudflare",
  "AI",
  "Frameworks",
  "Languages",
  "Platforms",
  "Third-party APIs",
] as const;
export type CatalogGroup = (typeof CATALOG_GROUPS)[number];

export type CatalogService = {
  id: string;
  name: string;
  group: CatalogGroup;
  /** Its logo from @loglane/logos, and the one drawn in dark mode when the logo is black. */
  logo?: LogoName;
  darkLogo?: LogoName;
  /** The Lucide icon of its kind when @loglane/logos has no logo for it. */
  icon: string;
  /** Other words the search finds it by: its vendor (aws, cloudflare), its kind (queue, llm), another name. */
  keywords?: string[];
  /** The filters that pick the service's spans: its dashboard template's big numbers count them. */
  base?: Filter[];
  queries: SuggestedQuery[];
};

// Filters
export const eq = (key: string, value: string, type: ValueType = "string"): Filter => ({ key, type, operation: "eq", value });
export const isIn = (key: string, ...values: string[]): Filter => ({ key, type: "string", operation: "in", value: values.join(",") });
export const exists = (key: string): Filter => ({ key, type: "string", operation: "exists" });
export const startsWith = (key: string, value: string): Filter => ({ key, type: "string", operation: "starts_with", value });
export const atLeast = (key: string, value: number): Filter => ({ key, type: "number", operation: "gte", value: String(value) });
export const below = (key: string, value: number): Filter => ({ key, type: "number", operation: "lt", value: String(value) });
export const isTrue = (key: string): Filter => ({ key, type: "boolean", operation: "eq", value: "true" });

export const SPANS = eq("$metadata.type", "span");
export const ERRORS = exists("$metadata.error");
export const kind = (...kinds: Array<"server" | "client" | "producer" | "consumer" | "internal">) =>
  kinds.length === 1 ? eq("$span.kind", kinds[0] ?? "") : isIn("$span.kind", ...kinds);
export const system = (...values: string[]) => (values.length === 1 ? eq("$span.system", values[0] ?? "") : isIn("$span.system", ...values));
export const spanName = (...names: string[]) => (names.length === 1 ? eq("$metadata.spanName", names[0] ?? "") : isIn("$metadata.spanName", ...names));

// Calculations
export const DURATION = "$metadata.duration";
export const count: Calculation = { operator: "count" };
export const of = (operator: Calculation["operator"], key = DURATION): Calculation => ({ operator, key, keyType: "number" });
export const p50 = of("median");
export const p95 = of("p95");
export const p99 = of("p99");
export const totalTime = of("sum");
export const heatmap = of("heatmap");

export type Group = string | [string, ValueType];
export type Spec = {
  id: string;
  title: string;
  description: string;
  filters: Filter[];
  calculations?: Calculation[];
  groupBy?: Group[];
  /** The calculation the groups are ranked by, highest first. */
  top?: Calculation;
  limit?: number;
  sketch?: SuggestedQuery["sketch"];
};

export const PERCENTILES = new Set(["median", "p75", "p90", "p95", "p99", "p999"]);

// The drawing follows the result's shape: a distribution, a ranking by latency or by volume, a table of several
// numbers per group, failures over time, groups over time.
export function sketchOf(spec: Spec, calculations: Calculation[]): SuggestedQuery["sketch"] {
  if (spec.sketch) return spec.sketch;
  if (calculations.some((calculation) => calculation.operator === "heatmap")) return "heatmap";
  if (spec.top && calculations.length >= 3) return "table";
  if (spec.top) return PERCENTILES.has(spec.top.operator) ? "ranked" : "common";
  if (spec.filters.includes(ERRORS)) return "spikes";
  return calculations.some((calculation) => PERCENTILES.has(calculation.operator)) ? "lines" : "stacked";
}

export function suggestion(serviceId: string, spec: Spec): SuggestedQuery {
  const calculations = spec.calculations ?? [count];
  const groupBys: GroupBy[] = (spec.groupBy ?? []).map((group) => (typeof group === "string" ? { type: "string", value: group } : { type: group[1], value: group[0] }));
  const top = spec.top;
  return {
    id: `${serviceId}.${spec.id}`,
    title: spec.title,
    description: spec.description,
    sketch: sketchOf(spec, calculations),
    query: (range: TimeRange): ExplorerQuery => ({
      ...defaultExplorerQuery(),
      range,
      calculations,
      filters: spec.filters,
      groupBys,
      ...(top ? { orderBy: { value: calculationAlias(top), order: "desc" as const }, limit: spec.limit ?? 10 } : {}),
    }),
  };
}

// Shared shapes: the same questions asked of a different system.
function databaseCoreQueries(match: Filter, name: string): Spec[] {
  const spans = [SPANS, match];
  return [
    {
      id: "slowest-queries",
      title: "Slowest queries",
      description: `The ${name} queries with the highest p99 duration.`,
      filters: spans,
      calculations: [p99, p95, count],
      groupBy: ["db.query.text"],
      top: p99,
    },
    {
      id: "frequent-queries",
      title: "Most frequent queries",
      description: "The queries that run most often. One running many times per request is an N+1.",
      filters: spans,
      calculations: [count, totalTime],
      groupBy: ["db.query.text"],
      top: count,
    },
    {
      id: "time-by-query",
      title: "Database time by query",
      description: `Where ${name} time goes: total duration per query.`,
      filters: spans,
      calculations: [totalTime, of("avg"), count],
      groupBy: ["db.query.text"],
      top: totalTime,
    },
    {
      id: "latency-by-operation",
      title: "Latency by operation",
      description: "p50 and p99 of each operation (SELECT, INSERT, UPDATE…), over time.",
      filters: spans,
      calculations: [p50, p99],
      groupBy: ["db.operation.name"],
    },
    {
      id: "errors",
      title: "Errors by code",
      description: `Failed ${name} calls by the database's own error code.`,
      filters: [...spans, ERRORS],
      groupBy: ["db.response.status_code"],
    },
    {
      id: "callers",
      title: "Database time by service",
      description: `Which services spend the most time waiting on ${name}.`,
      filters: spans,
      calculations: [totalTime, count],
      groupBy: ["$metadata.service"],
      top: totalTime,
    },
  ];
}

function messagingCoreQueries(match: Filter, name: string, destination: string): Spec[] {
  const spans = [SPANS, match];
  return [
    {
      id: "published",
      title: `Messages sent by ${destination}`,
      description: `How many messages each ${destination} receives from producers, over time.`,
      filters: [...spans, kind("producer")],
      groupBy: ["messaging.destination.name"],
    },
    {
      id: "slowest-sends",
      title: "Slowest sends",
      description: `The ${destination}s where sending to ${name} takes longest, by p99.`,
      filters: [...spans, kind("producer")],
      calculations: [p99, p95, count],
      groupBy: ["messaging.destination.name"],
      top: p99,
    },
    {
      id: "processing",
      title: "Processing time",
      description: `How long consumers take to process a message, by ${destination}.`,
      filters: [...spans, kind("consumer")],
      calculations: [p99, p50, count],
      groupBy: ["messaging.destination.name"],
      top: p99,
    },
    {
      id: "consumer-failures",
      title: "Processing failures",
      description: `Messages whose processing failed, by ${destination}.`,
      filters: [...spans, kind("consumer"), ERRORS],
      groupBy: ["messaging.destination.name"],
    },
    {
      id: "batch-sizes",
      title: "Batch sizes",
      description: "How many messages each batch carries, on average and at most.",
      filters: [...spans, exists("messaging.batch.message_count")],
      calculations: [of("avg", "messaging.batch.message_count"), of("max", "messaging.batch.message_count"), count],
      groupBy: ["messaging.destination.name"],
      top: count,
    },
  ];
}

export const INFERENCE = isIn("gen_ai.operation.name", "chat", "text_completion", "generate_content");
export const INPUT_TOKENS = of("sum", "gen_ai.usage.input_tokens");
export const OUTPUT_TOKENS = of("sum", "gen_ai.usage.output_tokens");

function modelCoreQueries(match: Filter[], name: string): Spec[] {
  // Token sums read the model calls only: an agent span repeats the usage of the calls under it.
  const calls = [SPANS, ...match, INFERENCE];
  return [
    {
      id: "tokens-by-model",
      title: "Tokens by model",
      description: `Input and output tokens per ${name} model.`,
      filters: calls,
      calculations: [INPUT_TOKENS, OUTPUT_TOKENS, count],
      groupBy: ["gen_ai.request.model"],
      top: INPUT_TOKENS,
    },
    {
      id: "latency-by-model",
      title: "Latency by model",
      description: "p50 and p99 duration of each model's calls.",
      filters: calls,
      calculations: [p99, p50, count],
      groupBy: ["gen_ai.request.model"],
      top: p99,
    },
    {
      id: "tokens-over-time",
      title: "Token usage over time",
      description: "Input and output tokens per model, over time.",
      filters: calls,
      calculations: [INPUT_TOKENS, OUTPUT_TOKENS],
      groupBy: ["gen_ai.request.model"],
      sketch: "stacked",
    },
    {
      id: "errors",
      title: "Failed calls",
      description: "Model calls that failed, by error: rate limits, timeouts, refusals.",
      filters: [...calls, ERRORS],
      groupBy: ["error.type"],
    },
    {
      id: "finish-reasons",
      title: "Finish reasons",
      description: "Why responses ended. Many `length` mean answers are cut off.",
      filters: calls,
      groupBy: ["gen_ai.response.finish_reasons", "gen_ai.request.model"],
      top: count,
    },
    {
      id: "cached-tokens",
      title: "Cached input tokens",
      description: "Input tokens read from the prompt cache, next to all input tokens.",
      filters: calls,
      calculations: [of("sum", "gen_ai.usage.cache_read.input_tokens"), INPUT_TOKENS],
      groupBy: ["gen_ai.request.model"],
      top: of("sum", "gen_ai.usage.cache_read.input_tokens"),
    },
  ];
}

export const HTTP_SERVER = [SPANS, kind("server"), exists("$span.method")];
export const HTTP_CLIENT = [SPANS, kind("client"), eq("$span.targetType", "http")];
export const LAMBDA = [SPANS, kind("server"), eq("cloud.platform", "aws_lambda")];
export const WORKER = [SPANS, exists("cloudflare.handler_type")];
export const AWS_API = eq("rpc.system", "aws-api");

// More filters and calculations
export const endsWith = (key: string, value: string): Filter => ({ key, type: "string", operation: "ends_with", value });
export const includes = (key: string, value: string): Filter => ({ key, type: "string", operation: "includes", value });
export const isNull = (key: string): Filter => ({ key, type: "string", operation: "is_null" });
export const status = (code: number): Filter => eq("$metadata.statusCode", String(code), "number");
export const between = (key: string, from: number, to: number): Filter[] => [atLeast(key, from), below(key, to)];
export const slowerThan = (ms: number): Filter => atLeast(DURATION, ms);
export const uniq = (key: string): Calculation => ({ operator: "uniq", key, keyType: "string" });
export const avg = of("avg");
export const longest = of("max");
/** Spans from an instrumentation whose scope name contains this: `opentelemetry.instrumentation.django`, `otelgin`. */
export const scope = (name: string): Filter => includes("scope.name", name);
/** Spans from services written in a language, by the SDK's telemetry.sdk.language. */
export const language = (value: string): Filter => eq("telemetry.sdk.language", value);
/** Calls to a host, or any of its subdomains. */
export const host = (domain: string): Filter => endsWith("$span.target", domain);
/** Database calls to a managed database's servers, by their address. */
export const serverHost = (domain: string): Filter => endsWith("server.address", domain);
const oneOf = (key: string, values: string[]) => (values.length === 1 ? eq(key, values[0] ?? "") : isIn(key, ...values));

export type ServiceEntry = Omit<CatalogService, "group">;
export type Visual = {
  logo?: LogoName;
  darkLogo?: LogoName;
  icon: string;
  keywords?: string[];
  /** The filters that pick the service's spans, for the shared queries; by default those all its queries share. */
  base?: Filter[];
};

const filterKey = (filter: Filter) => JSON.stringify(filter);
const SPANS_KEY = filterKey(SPANS);

function sharedFilters(specs: Spec[]): Filter[] {
  const [first, ...rest] = specs;
  if (!first) return [];
  return first.filters.filter((filter) => filter !== ERRORS && rest.every((spec) => spec.filters.some((other) => filterKey(other) === filterKey(filter))));
}

// The questions worth asking of any service's spans, once the filters that pick them are known.
function commonQueries(base: Filter[], name: string): Spec[] {
  if (!base.some((filter) => filterKey(filter) !== SPANS_KEY)) return [];
  const spans = base.some((filter) => filterKey(filter) === SPANS_KEY) ? base : [SPANS, ...base];
  return [
    {
      id: "slowest-span-names",
      title: "Slowest operations",
      description: `${name} spans by name, with the highest p95 first.`,
      filters: spans,
      calculations: [p95, p99, count],
      groupBy: ["$metadata.spanName"],
      top: p95,
    },
    {
      id: "latency-heatmap",
      title: "Latency heatmap",
      description: `Every ${name} span's duration over time. Drag around the slow ones to see what they share.`,
      filters: spans,
      calculations: [heatmap],
    },
    {
      id: "latency-over-time",
      title: "Latency over time",
      description: `p50, p95 and p99 of ${name} spans, over time.`,
      filters: spans,
      calculations: [p50, p95, p99],
    },
    {
      id: "by-service",
      title: "Usage by service",
      description: `Which of your services use ${name} most, with their p95 and total time.`,
      filters: spans,
      calculations: [count, p95, totalTime],
      groupBy: ["$metadata.service"],
      top: count,
    },
    {
      id: "errors-over-time",
      title: "Errors over time",
      description: `Failed ${name} spans per service, over time.`,
      filters: [...spans, ERRORS],
      groupBy: ["$metadata.service"],
    },
    {
      id: "error-messages",
      title: "Most common errors",
      description: `The errors ${name} spans fail with most, with numbers and ids stripped.`,
      filters: [...spans, ERRORS],
      groupBy: ["$metadata.errorTemplate"],
      top: count,
    },
    {
      id: "slow-spans",
      title: "Spans over a second",
      description: `${name} spans that took a second or more, by name.`,
      filters: [...spans, slowerThan(1000)],
      calculations: [count, p99],
      groupBy: ["$metadata.spanName"],
      top: count,
    },
  ];
}

// A service and its queries: its own first, then the shared ones it has no query of the same name for.
export function service(id: string, name: string, visual: Visual, specs: Spec[]): ServiceEntry {
  const { base, ...rest } = visual;
  const ids = new Set<string>();
  const titles = new Set<string>();
  const shared = base ?? sharedFilters(specs);
  const kept = [...specs, ...commonQueries(shared, name)].filter((spec) => {
    if (ids.has(spec.id) || titles.has(spec.title)) return false;
    ids.add(spec.id);
    titles.add(spec.title);
    return true;
  });
  return { id, name, ...rest, base: shared, queries: kept.map((spec) => suggestion(id, spec)) };
}

export const inGroup = (group: CatalogGroup, ...entries: ServiceEntry[]): CatalogService[] => entries.map((entry) => ({ ...entry, group }));

// The shapes

export function databaseQueries(match: Filter, name: string): Spec[] {
  const spans = [SPANS, match];
  return [
    ...databaseCoreQueries(match, name),
    {
      id: "busiest-tables",
      title: "Busiest tables",
      description: "The tables or collections that take the most queries, with their total time.",
      filters: spans,
      calculations: [count, totalTime, p95],
      groupBy: ["db.collection.name"],
      top: count,
    },
    {
      id: "slow-statements",
      title: "Statements over 500 ms",
      description: "How often each query takes half a second or more.",
      filters: [...spans, slowerThan(500)],
      calculations: [count, p99],
      groupBy: ["db.query.text"],
      top: count,
    },
    {
      id: "returned-rows",
      title: "Rows returned",
      description: "The queries that return the most rows, on average and at most.",
      filters: [...spans, exists("db.response.returned_rows")],
      calculations: [of("avg", "db.response.returned_rows"), of("max", "db.response.returned_rows"), count],
      groupBy: ["db.query.text"],
      top: of("avg", "db.response.returned_rows"),
    },
    {
      id: "databases",
      title: "Load by database",
      description: `Queries and total time per ${name} database.`,
      filters: spans,
      calculations: [count, totalTime, p95],
      groupBy: ["db.namespace"],
      top: totalTime,
    },
    {
      id: "servers",
      title: "Latency by server",
      description: `p99 per ${name} server, over time: one far above the rest is a struggling node or replica.`,
      filters: spans,
      calculations: [p99],
      groupBy: ["server.address"],
    },
    {
      id: "summaries",
      title: "Slowest query shapes",
      description: "Queries by their low-cardinality summary (SELECT users, INSERT orders), by p99.",
      filters: [...spans, exists("db.query.summary")],
      calculations: [p99, count],
      groupBy: ["db.query.summary"],
      top: p99,
    },
  ];
}

export function messagingQueries(match: Filter, name: string, destination: string): Spec[] {
  const spans = [SPANS, match];
  return [
    ...messagingCoreQueries(match, name, destination),
    {
      id: "consumer-groups",
      title: "Consumer groups",
      description: "Messages each consumer group processes, with its p95.",
      filters: [...spans, kind("consumer"), exists("messaging.consumer.group.name")],
      calculations: [count, p95],
      groupBy: ["messaging.consumer.group.name", "messaging.destination.name"],
      top: count,
    },
    {
      id: "producers",
      title: "Producers",
      description: `The services that send to ${name}, by ${destination}.`,
      filters: [...spans, kind("producer")],
      calculations: [count, p95],
      groupBy: ["$metadata.service", "messaging.destination.name"],
      top: count,
    },
    {
      id: "consumers",
      title: "Consumers",
      description: `The services that consume from ${name}, by ${destination}.`,
      filters: [...spans, kind("consumer")],
      calculations: [count, p95],
      groupBy: ["$metadata.service", "messaging.destination.name"],
      top: count,
    },
    {
      id: "failure-types",
      title: "Failure types",
      description: `Failed ${name} operations by error type.`,
      filters: [...spans, ERRORS],
      groupBy: ["error.type", "messaging.operation.name"],
      top: count,
    },
    {
      id: "message-sizes",
      title: "Message sizes",
      description: `Average and largest message body per ${destination}, in bytes.`,
      filters: [...spans, exists("messaging.message.body.size")],
      calculations: [of("avg", "messaging.message.body.size"), of("max", "messaging.message.body.size"), count],
      groupBy: ["messaging.destination.name"],
      top: of("max", "messaging.message.body.size"),
    },
    {
      id: "operations",
      title: "Operations over time",
      description: "send, receive, process, settle: how many of each, over time.",
      filters: spans,
      groupBy: ["messaging.operation.name"],
    },
  ];
}

export function modelQueries(match: Filter[], name: string): Spec[] {
  const calls = [SPANS, ...match, INFERENCE];
  return [
    ...modelCoreQueries(match, name),
    {
      id: "tokens-by-service",
      title: "Tokens by service",
      description: `Which of your services spend the most ${name} tokens.`,
      filters: calls,
      calculations: [INPUT_TOKENS, OUTPUT_TOKENS, count],
      groupBy: ["$metadata.service"],
      top: INPUT_TOKENS,
    },
    {
      id: "response-length",
      title: "Response length",
      description: "Average and longest response per model, in output tokens.",
      filters: calls,
      calculations: [of("avg", "gen_ai.usage.output_tokens"), of("max", "gen_ai.usage.output_tokens"), count],
      groupBy: ["gen_ai.request.model"],
      top: of("avg", "gen_ai.usage.output_tokens"),
    },
    {
      id: "prompt-size",
      title: "Prompt size",
      description: "Average and largest prompt per model, in input tokens.",
      filters: calls,
      calculations: [of("avg", "gen_ai.usage.input_tokens"), of("max", "gen_ai.usage.input_tokens"), count],
      groupBy: ["gen_ai.request.model"],
      top: of("avg", "gen_ai.usage.input_tokens"),
    },
    {
      id: "long-calls",
      title: "Calls over 30 seconds",
      description: "Model calls that took half a minute or more, by model.",
      filters: [...calls, slowerThan(30_000)],
      calculations: [count, longest],
      groupBy: ["gen_ai.request.model"],
      top: count,
    },
    {
      id: "time-to-first-token",
      title: "Time to first token",
      description: "How long streamed responses take to start, in seconds, by model.",
      filters: [SPANS, ...match, exists("gen_ai.response.time_to_first_chunk")],
      calculations: [of("p95", "gen_ai.response.time_to_first_chunk"), of("median", "gen_ai.response.time_to_first_chunk")],
      groupBy: ["gen_ai.request.model"],
      top: of("p95", "gen_ai.response.time_to_first_chunk"),
    },
    {
      id: "model-drift",
      title: "Requested and served model",
      description: "The model each call asked for next to the one that answered.",
      filters: calls,
      groupBy: ["gen_ai.request.model", "gen_ai.response.model"],
      top: count,
    },
    {
      id: "operations",
      title: "Operations",
      description: "Chat, embeddings, tool calls: every operation and its p95.",
      filters: [SPANS, ...match],
      calculations: [count, p95],
      groupBy: ["gen_ai.operation.name"],
      top: count,
    },
    {
      id: "temperature",
      title: "Calls by temperature",
      description: "How each model is called: the temperatures requested, and how slow each is.",
      filters: [...calls, exists("gen_ai.request.temperature")],
      calculations: [count, p95],
      groupBy: ["gen_ai.request.model", ["gen_ai.request.temperature", "number"]],
      top: count,
    },
  ];
}

// An outside API your services call over HTTP, by its host.
export function httpApiQueries(match: Filter, name: string): Spec[] {
  const calls = [...HTTP_CLIENT, match];
  return [
    {
      id: "endpoints",
      title: "Calls by endpoint",
      description: `Every ${name} endpoint your services call, busiest first.`,
      filters: calls,
      calculations: [count, p95],
      groupBy: ["$span.method", "$span.route"],
      top: count,
    },
    {
      id: "slowest-endpoints",
      title: "Slowest endpoints",
      description: `${name} endpoints by p95 duration.`,
      filters: calls,
      calculations: [p95, p99, count],
      groupBy: ["$span.method", "$span.route"],
      top: p95,
    },
    {
      id: "errors-by-status",
      title: "Errors by status",
      description: `${name} calls answered with a 4xx or 5xx, per endpoint and status.`,
      filters: [...calls, atLeast("$metadata.statusCode", 400)],
      groupBy: ["$span.route", ["$metadata.statusCode", "number"]],
      top: count,
    },
    {
      id: "rate-limited",
      title: "Rate limited",
      description: `Calls ${name} refused with a 429, per service and endpoint.`,
      filters: [...calls, status(429)],
      groupBy: ["$metadata.service", "$span.route"],
      top: count,
    },
    {
      id: "server-errors",
      title: "5xx over time",
      description: `${name}'s own failures, per endpoint, over time.`,
      filters: [...calls, atLeast("$metadata.statusCode", 500)],
      groupBy: ["$span.route"],
      sketch: "spikes",
    },
    {
      id: "no-response",
      title: "Failed without a response",
      description: "Calls that ended with no status at all: timeouts, refused connections, DNS failures.",
      filters: [...calls, ERRORS, isNull("$metadata.statusCode")],
      groupBy: ["$metadata.errorTemplate"],
      top: count,
    },
    {
      id: "status-codes",
      title: "Status codes over time",
      description: `${name} calls by status code, over time.`,
      filters: calls,
      groupBy: [["$metadata.statusCode", "number"]],
    },
    {
      id: "time-by-endpoint",
      title: "Time spent by endpoint",
      description: `Where your services wait on ${name}: total duration per endpoint.`,
      filters: calls,
      calculations: [totalTime, avg, count],
      groupBy: ["$span.route"],
      top: totalTime,
    },
  ];
}

// An AWS service, called through the AWS SDK; rpc.service is spelled differently by each SDK, so every spelling.
export function awsQueries(services: string[], name: string, resource?: { key: string; label: string }): Spec[] {
  const calls = [SPANS, AWS_API, oneOf("rpc.service", services)];
  return [
    {
      id: "slowest-operations",
      title: "Slowest operations",
      description: `${name} operations by p99 duration.`,
      filters: calls,
      calculations: [p99, p95, count],
      groupBy: ["rpc.method"],
      top: p99,
    },
    {
      id: "busiest-operations",
      title: "Busiest operations",
      description: `${name} operations by calls, with their total time.`,
      filters: calls,
      calculations: [count, totalTime],
      groupBy: ["rpc.method"],
      top: count,
    },
    {
      id: "operations-over-time",
      title: "Calls over time",
      description: `${name} calls per operation, over time.`,
      filters: calls,
      groupBy: ["rpc.method"],
    },
    {
      id: "errors",
      title: "Errors by operation",
      description: `Failed ${name} calls per operation and status.`,
      filters: [...calls, ERRORS],
      groupBy: ["rpc.method", ["$metadata.statusCode", "number"]],
      top: count,
    },
    {
      id: "client-errors",
      title: "Refused calls (4xx)",
      description: "Calls AWS refused: missing permissions, bad input, throttling, missing resources.",
      filters: [...calls, ...between("$metadata.statusCode", 400, 500)],
      groupBy: ["rpc.method", ["$metadata.statusCode", "number"]],
      top: count,
    },
    {
      id: "server-errors",
      title: "AWS-side failures (5xx)",
      description: `${name} calls that failed on AWS's side, over time.`,
      filters: [...calls, atLeast("$metadata.statusCode", 500)],
      groupBy: ["rpc.method"],
      sketch: "spikes",
    },
    ...(resource
      ? [
          {
            id: "busiest-resources",
            title: `Busiest ${resource.label}`,
            description: `Calls per ${resource.label.replace(/s$/, "")} and operation.`,
            filters: [...calls, exists(resource.key)],
            calculations: [count, p95],
            groupBy: [resource.key, "rpc.method"],
            top: count,
          },
          {
            id: "slowest-resources",
            title: `Slowest ${resource.label}`,
            description: `${resource.label.charAt(0).toUpperCase()}${resource.label.slice(1)} by p99 duration.`,
            filters: [...calls, exists(resource.key)],
            calculations: [p99, count],
            groupBy: [resource.key],
            top: p99,
          },
        ]
      : []),
  ];
}

// A gRPC API, such as Google Cloud's, by the services its methods belong to.
export function grpcApiQueries(match: Filter, name: string): Spec[] {
  const calls = [SPANS, system("grpc"), match];
  return [
    {
      id: "slowest-methods",
      title: "Slowest methods",
      description: `${name} methods by p99 duration.`,
      filters: calls,
      calculations: [p99, p95, count],
      groupBy: ["rpc.service", "rpc.method"],
      top: p99,
    },
    {
      id: "busiest-methods",
      title: "Busiest methods",
      description: `${name} methods by calls, with their total time.`,
      filters: calls,
      calculations: [count, totalTime],
      groupBy: ["rpc.method"],
      top: count,
    },
    {
      id: "status-codes",
      title: "Status codes",
      description: "Calls by gRPC status code, over time: 4 is a deadline, 8 exhausted quota, 14 unavailable.",
      filters: calls,
      groupBy: [["rpc.grpc.status_code", "number"]],
    },
    {
      id: "errors",
      title: "Errors by method",
      description: "Failed calls per method and status code.",
      filters: [...calls, ERRORS],
      groupBy: ["rpc.method", ["rpc.grpc.status_code", "number"]],
      top: count,
    },
    {
      id: "quota",
      title: "Quota exhausted",
      description: "Calls refused with RESOURCE_EXHAUSTED, per method and service.",
      filters: [...calls, eq("rpc.grpc.status_code", "8", "number")],
      groupBy: ["rpc.method", "$metadata.service"],
      top: count,
    },
    {
      id: "deadlines",
      title: "Deadline exceeded",
      description: "Calls that ran out of time, per method.",
      filters: [...calls, eq("rpc.grpc.status_code", "4", "number")],
      calculations: [count, p99],
      groupBy: ["rpc.method"],
      top: count,
    },
  ];
}

export type InternalSpans = { filters: Filter[]; label: string; groupBy: Group[] };

// A web framework: its server spans, found by `server`, and the spans it adds inside a request, if any.
export function frameworkQueries(server: Filter[], name: string, inside?: InternalSpans): Spec[] {
  return [
    {
      id: "slowest-routes",
      title: "Slowest routes",
      description: `${name} routes by p95 duration.`,
      filters: server,
      calculations: [p95, p99, count],
      groupBy: ["$span.method", "$span.route"],
      top: p95,
    },
    {
      id: "busiest-routes",
      title: "Busiest routes",
      description: `The ${name} routes that take the most requests.`,
      filters: server,
      calculations: [count, p95],
      groupBy: ["$span.method", "$span.route"],
      top: count,
    },
    {
      id: "server-errors",
      title: "5xx by route",
      description: "Requests that ended in a server error, per route and status code.",
      filters: [...server, atLeast("$metadata.statusCode", 500)],
      groupBy: ["$span.route", ["$metadata.statusCode", "number"]],
      top: count,
    },
    {
      id: "client-errors",
      title: "4xx by route",
      description: "Bad requests, missing pages and refused credentials, per route.",
      filters: [...server, ...between("$metadata.statusCode", 400, 500)],
      groupBy: ["$span.route", ["$metadata.statusCode", "number"]],
      top: count,
    },
    {
      id: "time-by-route",
      title: "Time spent by route",
      description: "Total request time per route: where a faster route saves the most.",
      filters: server,
      calculations: [totalTime, avg, count],
      groupBy: ["$span.method", "$span.route"],
      top: totalTime,
    },
    {
      id: "slow-requests",
      title: "Requests over a second",
      description: "How often each route takes a second or more.",
      filters: [...server, slowerThan(1000)],
      calculations: [count, p99],
      groupBy: ["$span.method", "$span.route"],
      top: count,
    },
    {
      id: "status-codes",
      title: "Status codes over time",
      description: "Requests by status code, over time. A rise in 5xx stands out.",
      filters: server,
      groupBy: [["$metadata.statusCode", "number"]],
    },
    {
      id: "response-sizes",
      title: "Largest responses",
      description: "Average and largest response body per route, in bytes.",
      filters: [...server, exists("http.response.body.size")],
      calculations: [of("avg", "http.response.body.size"), of("max", "http.response.body.size"), count],
      groupBy: ["$span.route"],
      top: of("avg", "http.response.body.size"),
    },
    ...(inside
      ? [
          {
            id: "slowest-inside",
            title: `Slowest ${inside.label}`,
            description: `${inside.label.charAt(0).toUpperCase()}${inside.label.slice(1)} by p95 duration.`,
            filters: inside.filters,
            calculations: [p95, p99, count],
            groupBy: inside.groupBy,
            top: p95,
          },
          {
            id: "time-inside",
            title: `Time in ${inside.label}`,
            description: `Total time spent in each of the ${inside.label}.`,
            filters: inside.filters,
            calculations: [totalTime, count],
            groupBy: inside.groupBy,
            top: totalTime,
          },
          {
            id: "errors-inside",
            title: `Failing ${inside.label}`,
            description: `${inside.label.charAt(0).toUpperCase()}${inside.label.slice(1)} that threw.`,
            filters: [...inside.filters, ERRORS],
            groupBy: inside.groupBy,
            top: count,
          },
        ]
      : []),
  ];
}

// Services written in a language, by the SDK they report with.
export function runtimeQueries(value: string, name: string): Spec[] {
  const spans = [SPANS, language(value)];
  const servers = [...spans, kind("server", "consumer")];
  return [
    {
      id: "slowest-services",
      title: "Slowest services",
      description: `Your ${name} services by p95 request duration.`,
      filters: servers,
      calculations: [p95, p99, count],
      groupBy: ["$metadata.service"],
      top: p95,
    },
    {
      id: "busiest-services",
      title: "Busiest services",
      description: `Your ${name} services by requests and messages handled.`,
      filters: servers,
      calculations: [count, p95],
      groupBy: ["$metadata.service"],
      top: count,
    },
    {
      id: "failing-services",
      title: "Errors by service",
      description: `Failed spans per ${name} service.`,
      filters: [...spans, ERRORS],
      groupBy: ["$metadata.service"],
      top: count,
    },
    {
      id: "slowest-endpoints",
      title: "Slowest endpoints",
      description: `The routes your ${name} services serve, by p95.`,
      filters: [...servers, exists("$span.route")],
      calculations: [p95, count],
      groupBy: ["$metadata.service", "$span.method", "$span.route"],
      top: p95,
    },
    {
      id: "dependencies",
      title: "Slowest dependencies",
      description: `The databases, queues and APIs your ${name} services call, by p95.`,
      filters: [...spans, kind("client", "producer")],
      calculations: [p95, count],
      groupBy: ["$span.targetType", "$span.target"],
      top: p95,
    },
    {
      id: "runtime-versions",
      title: "Runtime versions",
      description: `Which ${name} versions your services run, and how many services run each.`,
      filters: [...spans, exists("process.runtime.version")],
      calculations: [uniq("$metadata.service"), count],
      groupBy: ["process.runtime.name", "process.runtime.version"],
      top: uniq("$metadata.service"),
    },
    {
      id: "sdk-versions",
      title: "OpenTelemetry SDK versions",
      description: "The SDK version each service reports with: old ones miss newer attributes.",
      filters: spans,
      calculations: [count],
      groupBy: ["$metadata.service", "telemetry.sdk.version"],
      top: count,
    },
    {
      id: "instrumentations",
      title: "Instrumentations",
      description: `Every instrumentation your ${name} services load, by the spans it makes.`,
      filters: spans,
      calculations: [count, uniq("$metadata.service")],
      groupBy: ["scope.name"],
      top: count,
      limit: 50,
    },
    {
      id: "service-versions",
      title: "Service versions",
      description: "Spans per service and version: a deploy shows as a new version taking over.",
      filters: [...spans, exists("service.version")],
      groupBy: ["$metadata.service", "service.version"],
      top: count,
    },
    {
      id: "hosts",
      title: "Slowest hosts",
      description: "Hosts by p95 request duration: one far above the rest is a noisy neighbour.",
      filters: [...servers, exists("host.name")],
      calculations: [p95, count],
      groupBy: ["host.name"],
      top: p95,
    },
    {
      id: "environments",
      title: "Spans by environment",
      description: "Production, staging, development: which environment each service reports from.",
      filters: spans,
      groupBy: ["deployment.environment.name", "$metadata.service"],
      top: count,
    },
  ];
}

export type PlatformKeys = { region?: string; instance?: string; version?: string };

// Where services run: a cloud platform or container runtime, by its resource attributes.
export function platformQueries(base: Filter[], name: string, keys: PlatformKeys): Spec[] {
  const servers = [...base, kind("server", "consumer")];
  const specs: Spec[] = [
    {
      id: "slowest-services",
      title: "Slowest services",
      description: `Services on ${name} by p95 request duration.`,
      filters: servers,
      calculations: [p95, p99, count],
      groupBy: ["$metadata.service"],
      top: p95,
    },
    {
      id: "busiest-services",
      title: "Busiest services",
      description: `Services on ${name} by requests handled.`,
      filters: servers,
      calculations: [count, p95],
      groupBy: ["$metadata.service"],
      top: count,
    },
    {
      id: "failing-services",
      title: "Errors by service",
      description: `Failed spans per service on ${name}.`,
      filters: [...base, ERRORS],
      groupBy: ["$metadata.service"],
      top: count,
    },
  ];
  if (keys.region)
    specs.push(
      {
        id: "regions",
        title: "Latency by region",
        description: "p95 request duration per region and service.",
        filters: servers,
        calculations: [p95, count],
        groupBy: [keys.region, "$metadata.service"],
        top: p95,
      },
      {
        id: "region-errors",
        title: "Errors by region",
        description: "Failed spans per region: one region failing alone points at the platform.",
        filters: [...base, ERRORS],
        groupBy: [keys.region],
        top: count,
      },
    );
  if (keys.version)
    specs.push(
      {
        id: "versions",
        title: "Latency by version",
        description: "p95 per service and deployed version, to compare a new release with the last.",
        filters: servers,
        calculations: [p95, count],
        groupBy: ["$metadata.service", keys.version],
        top: p95,
      },
      {
        id: "version-errors",
        title: "Errors by version",
        description: "Failed spans per service and version, over time: a bad deploy shows as a new line.",
        filters: [...base, ERRORS],
        groupBy: ["$metadata.service", keys.version],
      },
    );
  if (keys.instance)
    specs.push(
      {
        id: "instances",
        title: "Slowest instances",
        description: "Instances by p95 request duration: one far above the rest is unhealthy.",
        filters: servers,
        calculations: [p95, count],
        groupBy: ["$metadata.service", keys.instance],
        top: p95,
      },
      {
        id: "instance-count",
        title: "Instances per service",
        description: "How many instances each service ran on in the range.",
        filters: base,
        calculations: [uniq(keys.instance), count],
        groupBy: ["$metadata.service"],
        top: uniq(keys.instance),
      },
    );
  return specs;
}

// A document database: collections and operations rather than SQL text.
export function documentQueries(match: Filter, name: string): Spec[] {
  const spans = [SPANS, match];
  return [
    {
      id: "slowest-operations",
      title: "Slowest operations",
      description: `${name} operations per collection by p99 duration.`,
      filters: spans,
      calculations: [p99, p95, count],
      groupBy: ["db.collection.name", "db.operation.name"],
      top: p99,
    },
    {
      id: "busiest-collections",
      title: "Busiest collections",
      description: "The collections that take the most operations.",
      filters: spans,
      calculations: [count, totalTime],
      groupBy: ["db.collection.name"],
      top: count,
    },
    {
      id: "operation-mix",
      title: "Operation mix",
      description: "Reads, writes and queries: how many of each, over time.",
      filters: spans,
      groupBy: ["db.operation.name"],
    },
    {
      id: "time-by-collection",
      title: "Time by collection",
      description: `Where ${name} time goes, per collection.`,
      filters: spans,
      calculations: [totalTime, avg, count],
      groupBy: ["db.collection.name"],
      top: totalTime,
    },
    {
      id: "errors",
      title: "Errors by code",
      description: `Failed ${name} operations by the database's error code.`,
      filters: [...spans, ERRORS],
      groupBy: ["db.response.status_code", "db.collection.name"],
      top: count,
    },
    {
      id: "slow-operations",
      title: "Operations over 500 ms",
      description: "How often each operation takes half a second or more, per collection.",
      filters: [...spans, slowerThan(500)],
      calculations: [count, p99],
      groupBy: ["db.collection.name", "db.operation.name"],
      top: count,
    },
    {
      id: "databases",
      title: "Load by database",
      description: `Operations and total time per ${name} database.`,
      filters: spans,
      calculations: [count, totalTime],
      groupBy: ["db.namespace"],
      top: totalTime,
    },
  ];
}

// A cache or key-value store: commands, not queries.
export function cacheQueries(match: Filter[], name: string): Spec[] {
  const spans = [SPANS, ...match];
  return [
    {
      id: "slowest-commands",
      title: "Slowest commands",
      description: `${name} commands by p99 duration.`,
      filters: spans,
      calculations: [p99, p50, count],
      groupBy: ["db.operation.name"],
      top: p99,
    },
    {
      id: "command-volume",
      title: "Command volume",
      description: "How many of each command run, over time.",
      filters: spans,
      groupBy: ["db.operation.name"],
    },
    {
      id: "time-by-command",
      title: "Time by command",
      description: `Where ${name} time goes: total duration per command.`,
      filters: spans,
      calculations: [totalTime, count],
      groupBy: ["db.operation.name"],
      top: totalTime,
    },
    {
      id: "errors",
      title: "Errors by code",
      description: `Failed ${name} commands by error prefix and command.`,
      filters: [...spans, ERRORS],
      groupBy: ["db.response.status_code", "db.operation.name"],
      top: count,
    },
    {
      id: "servers",
      title: "Latency by server",
      description: `p99 per ${name} node, over time.`,
      filters: spans,
      calculations: [p99],
      groupBy: ["server.address"],
    },
    {
      id: "slow-commands",
      title: "Commands over 50 ms",
      description: "A cache command should take a millisecond or two: these took 50 or more.",
      filters: [...spans, slowerThan(50)],
      calculations: [count, longest],
      groupBy: ["db.operation.name", "$metadata.service"],
      top: count,
    },
    {
      id: "command-mix",
      title: "Commands by service",
      description: `Which service sends which ${name} commands.`,
      filters: spans,
      calculations: [count, p95],
      groupBy: ["$metadata.service", "db.operation.name"],
      top: count,
    },
  ];
}

// A vector database, as OpenLLMetry and the vendors' instrumentations trace it.
export function vectorQueries(match: Filter[], name: string): Spec[] {
  const spans = [SPANS, ...match];
  return [
    {
      id: "slowest-operations",
      title: "Slowest operations",
      description: `${name} queries, upserts and deletes by p95.`,
      filters: spans,
      calculations: [p95, p99, count],
      groupBy: ["$metadata.spanName"],
      top: p95,
    },
    {
      id: "operation-volume",
      title: "Operations over time",
      description: "Queries, upserts and deletes, over time.",
      filters: spans,
      groupBy: ["$metadata.spanName"],
    },
    {
      id: "busiest-collections",
      title: "Busiest indexes",
      description: "The indexes or collections that take the most operations.",
      filters: [...spans, exists("db.collection.name")],
      calculations: [count, p95],
      groupBy: ["db.collection.name"],
      top: count,
    },
    {
      id: "slowest-collections",
      title: "Slowest indexes",
      description: "Indexes or collections by p99 duration.",
      filters: [...spans, exists("db.collection.name")],
      calculations: [p99, count],
      groupBy: ["db.collection.name"],
      top: p99,
    },
    {
      id: "top-k",
      title: "Results requested",
      description: "The top-k each query asks for, on average and at most.",
      filters: [...spans, exists("db.vector.query.top_k")],
      calculations: [of("avg", "db.vector.query.top_k"), of("max", "db.vector.query.top_k"), count],
      groupBy: ["$metadata.service"],
      top: count,
    },
    {
      id: "errors",
      title: "Failing operations",
      description: `${name} operations that failed, by name.`,
      filters: [...spans, ERRORS],
      groupBy: ["$metadata.spanName"],
      top: count,
    },
  ];
}
