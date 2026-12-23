import { LAKE_TABLE_ADDRESS } from "@loglane/basin-sql";
import type { AlignedBuckets } from "@loglane/core/bucketing";
import { lakeBucketSql } from "../engine/buckets";
import { derivedSql, lakeValueSql, type ResolvedKey, SPAN_KIND_ATTR_SQL } from "../engine/fields";
import { epochMsSql, type LakeScope, lakeWhere } from "../engine/lake-sql";
import { quoteIdentifier, sqlString } from "../engine/sql";
import { LAKE_COUNT, lakeAverageSql, lakeCountIfSql, waePercentileWeightSql, waeWeightSql, waeZeroPercentileWeightSql } from "../engine/aggregates";
import { waeBucketSql } from "../engine/buckets";
import { waeBlob, waeDouble } from "../engine/fields";
import { type WaeScope, waeWhere } from "../engine/wae-sql";

// SQL for the services, service map and metrics views. Each reads the one lake table, so whatever
// needs a join (the service map) reads rows here and joins them in the worker.

const FROM = LAKE_TABLE_ADDRESS;
const TS_MS = epochMsSql(`"timestamp"`);

export const IS_SPAN = `"type" = 'span'`;
// The OTLP receiver sets level "error" on exactly the spans it gives an error (status error, HTTP 5xx,
// or a client 4xx), so this matches the `$metadata.level = error` filter the Explore links use.
export const IS_ERROR = `"level" = 'error'`;
export const KIND = derivedSql("kind");
export const IS_ENTRY = `${KIND} IN ('server', 'consumer')`;
const ENTRY = (expression: string) => `CASE WHEN ${IS_ENTRY} THEN ${expression} END`;
const DURATION = `"durationMs"`;

export const MAX_SERVICES = 200;

const serviceScope = (service?: string) => [IS_SPAN, `"service" IS NOT NULL`, ...(service ? [`"service" = ${sqlString(service, "lake")}`] : [])];

// Every statistic twice: over entry spans (server or consumer, or root, when the kind is inferred)
// and over all spans, so a service whose spans give no entry still shows up, on all its spans.
export function serviceSummarySql(scope: LakeScope, service?: string): string {
  const select = [
    `"service"`,
    `${LAKE_COUNT} AS "n"`,
    `${lakeCountIfSql(IS_ERROR)} AS "errors"`,
    `approx_percentile_cont(${DURATION}, 0.5) AS "p50"`,
    `approx_percentile_cont(${DURATION}, 0.9) AS "p90"`,
    `approx_percentile_cont(${DURATION}, 0.95) AS "p95"`,
    `approx_percentile_cont(${DURATION}, 0.99) AS "p99"`,
    `${lakeAverageSql(DURATION)} AS "avg"`,
    `${lakeCountIfSql(IS_ENTRY)} AS "en"`,
    `${lakeCountIfSql(`${IS_ENTRY} AND ${IS_ERROR}`)} AS "eerrors"`,
    `approx_percentile_cont(${ENTRY(DURATION)}, 0.5) AS "ep50"`,
    `approx_percentile_cont(${ENTRY(DURATION)}, 0.9) AS "ep90"`,
    `approx_percentile_cont(${ENTRY(DURATION)}, 0.95) AS "ep95"`,
    `approx_percentile_cont(${ENTRY(DURATION)}, 0.99) AS "ep99"`,
    `${lakeAverageSql(ENTRY(DURATION))} AS "eavg"`,
    `MAX(${TS_MS}) AS "lastMs"`,
  ];
  return `SELECT ${select.join(", ")}\nFROM ${FROM}\nWHERE ${lakeWhere(scope, serviceScope(service))}\nGROUP BY "service"\nORDER BY "n" DESC\nLIMIT ${MAX_SERVICES}`;
}

export function serviceSeriesSql(scope: LakeScope, plan: AlignedBuckets, service?: string): string {
  const select = [
    `${lakeBucketSql(plan)} AS "bucket"`,
    `"service"`,
    `${LAKE_COUNT} AS "n"`,
    `${lakeCountIfSql(IS_ERROR)} AS "errors"`,
    `approx_percentile_cont(${DURATION}, 0.9) AS "p90"`,
    `${lakeCountIfSql(IS_ENTRY)} AS "en"`,
    `${lakeCountIfSql(`${IS_ENTRY} AND ${IS_ERROR}`)} AS "eerrors"`,
    `approx_percentile_cont(${ENTRY(DURATION)}, 0.9) AS "ep90"`,
  ];
  const limit = plan.count * (service ? 1 : MAX_SERVICES);
  return `SELECT ${select.join(", ")}\nFROM ${FROM}\nWHERE ${lakeWhere(scope, serviceScope(service))}\nGROUP BY "bucket", "service"\nORDER BY "bucket"\nLIMIT ${limit}`;
}

export const BREAKDOWNS = ["endpoints", "operations", "dependencies"] as const;
export type Breakdown = (typeof BREAKDOWNS)[number];

// The group columns of each breakdown, named after the derived keys an Explore link groups by.
export const BREAKDOWN_GROUPS: Record<Breakdown, Array<{ column: string; key: string }>> = {
  endpoints: [
    { column: "method", key: "$span.method" },
    { column: "route", key: "$span.route" },
  ],
  operations: [{ column: "spanName", key: "$metadata.spanName" }],
  dependencies: [
    { column: "targetType", key: "$span.targetType" },
    { column: "target", key: "$span.target" },
    { column: "system", key: "$span.system" },
  ],
};

const GROUP_SQL: Record<string, string> = {
  method: derivedSql("method"),
  route: derivedSql("route"),
  spanName: `"spanName"`,
  targetType: derivedSql("targetType"),
  target: derivedSql("target"),
  system: derivedSql("system"),
};

export function breakdownConditions(breakdown: Breakdown): string[] {
  if (breakdown === "endpoints") return [IS_ENTRY, `${GROUP_SQL.route} IS NOT NULL`];
  if (breakdown === "dependencies") return [`${KIND} IN ('client', 'producer')`, `${GROUP_SQL.targetType} IS NOT NULL`];
  // The work the service does itself: its calls out are on the dependencies tab.
  return [`COALESCE(${KIND}, '') NOT IN ('client', 'producer')`];
}

// Grouped by the expressions, not their aliases: an alias such as "method" names a column of the
// table too, and GROUP BY would then pick the raw column over the derived value.
export function breakdownSql(scope: LakeScope, service: string, breakdown: Breakdown, limit: number): string {
  const groups = BREAKDOWN_GROUPS[breakdown];
  const select = [
    ...groups.map((group) => `${GROUP_SQL[group.column]} AS "${group.column}"`),
    `${LAKE_COUNT} AS "n"`,
    `${lakeCountIfSql(IS_ERROR)} AS "errors"`,
    `approx_percentile_cont(${DURATION}, 0.5) AS "p50"`,
    `approx_percentile_cont(${DURATION}, 0.9) AS "p90"`,
    `approx_percentile_cont(${DURATION}, 0.95) AS "p95"`,
    `approx_percentile_cont(${DURATION}, 0.99) AS "p99"`,
    `${lakeAverageSql(DURATION)} AS "avg"`,
  ];
  const where = lakeWhere(scope, [...serviceScope(service), ...breakdownConditions(breakdown)]);
  return `SELECT ${select.join(", ")}\nFROM ${FROM}\nWHERE ${where}\nGROUP BY ${groups.map((group) => GROUP_SQL[group.column]).join(", ")}\nORDER BY "n" DESC\nLIMIT ${limit}`;
}

// ---------- the same statistics from Analytics Engine ----------
//
// Each query returns the columns of its lake twin, so the rows go through the same code. Counts are sums of
// the points' sampling weights. A percentile or average over a subset (entry spans, spans with a duration)
// gives the other points no weight, and `dn`/`edn` count the points that had a duration, so a group with
// none reads as null, as the lake's NULL does.

const W = waeWeightSql();
const WAE_DURATION = waeDouble("durationMs");
const WAE_HAS_DURATION = `${WAE_DURATION} >= 0`;
const WAE_IS_ENTRY = `${waeBlob("kind")} IN ('server', 'consumer')`;
const WAE_IS_ERROR = `${waeBlob("level")} = 'error'`;
const wSum = (condition: string) => `SUM(if(${condition}, ${W}, 0.0))`;
const wQuantile = (q: number, condition: string) => `quantileExactWeighted(${q})(${WAE_DURATION}, if(${condition}, ${waePercentileWeightSql()}, ${waeZeroPercentileWeightSql()}))`;
const wAvg = (condition: string) => `SUM(if(${condition}, ${WAE_DURATION} * ${W}, 0.0)) / ${wSum(condition)}`;
const both = (...conditions: string[]) => conditions.join(" AND ");

const waeServiceScope = (service?: string) => [
  `${waeBlob("type")} = 'span'`,
  `${waeBlob("service")} != ''`,
  ...(service ? [`${waeBlob("service")} = ${sqlString(service, "wae")}`] : []),
];

function waeStatistics(prefix: "" | "e", subset: string | null, quantiles: Array<[string, number]>): string[] {
  const within = (condition: string) => (subset ? both(subset, condition) : condition);
  return [
    `${subset ? wSum(subset) : `SUM(${W})`} AS ${prefix ? "en" : "n"}`,
    `${wSum(within(WAE_IS_ERROR))} AS ${prefix}errors`,
    ...quantiles.map(([name, q]) => `${wQuantile(q, within(WAE_HAS_DURATION))} AS ${prefix}${name}`),
    `${wSum(within(WAE_HAS_DURATION))} AS ${prefix}dn`,
  ];
}

const ALL_QUANTILES: Array<[string, number]> = [
  ["p50", 0.5],
  ["p90", 0.9],
  ["p95", 0.95],
  ["p99", 0.99],
];

export function waeServiceSummarySql(scope: WaeScope, service?: string): string {
  const select = [
    `${waeBlob("service")} AS service`,
    ...waeStatistics("", null, ALL_QUANTILES),
    `${wAvg(WAE_HAS_DURATION)} AS avg`,
    ...waeStatistics("e", WAE_IS_ENTRY, ALL_QUANTILES),
    `${wAvg(both(WAE_IS_ENTRY, WAE_HAS_DURATION))} AS eavg`,
    `max(${waeDouble("timestampMs")}) AS lastMs`,
  ];
  return `SELECT ${select.join(", ")}\nFROM ${quoteIdentifier(scope.dataset)}\nWHERE ${waeWhere(scope, waeServiceScope(service))}\nGROUP BY service\nORDER BY n DESC\nLIMIT ${MAX_SERVICES}\nFORMAT JSON`;
}

export function waeServiceSeriesSql(scope: WaeScope, plan: AlignedBuckets, service?: string): string {
  const select = [
    `${waeBucketSql(plan, waeDouble("timestampMs"))} AS bucket`,
    `${waeBlob("service")} AS service`,
    ...waeStatistics("", null, [["p90", 0.9]]),
    ...waeStatistics("e", WAE_IS_ENTRY, [["p90", 0.9]]),
  ];
  const limit = plan.count * (service ? 1 : MAX_SERVICES);
  return `SELECT ${select.join(", ")}\nFROM ${quoteIdentifier(scope.dataset)}\nWHERE ${waeWhere(scope, waeServiceScope(service))}\nGROUP BY bucket, service\nORDER BY bucket\nLIMIT ${limit}\nFORMAT JSON`;
}

const WAE_GROUP_SQL: Record<string, string> = {
  method: waeBlob("spanMethod"),
  route: waeBlob("route"),
  spanName: waeBlob("spanName"),
  targetType: waeBlob("targetType"),
  target: waeBlob("target"),
  system: waeBlob("system"),
};

function waeBreakdownConditions(breakdown: Breakdown): string[] {
  if (breakdown === "endpoints") return [WAE_IS_ENTRY, `${WAE_GROUP_SQL.route} != ''`];
  if (breakdown === "dependencies") return [`${waeBlob("kind")} IN ('client', 'producer')`, `${WAE_GROUP_SQL.targetType} != ''`];
  return [`${waeBlob("kind")} NOT IN ('client', 'producer')`];
}

export function waeBreakdownSql(scope: WaeScope, service: string, breakdown: Breakdown, limit: number): string {
  const groups = BREAKDOWN_GROUPS[breakdown];
  const select = [...groups.map((group) => `${WAE_GROUP_SQL[group.column]} AS ${group.column}`), ...waeStatistics("", null, ALL_QUANTILES), `${wAvg(WAE_HAS_DURATION)} AS avg`];
  const where = waeWhere(scope, [...waeServiceScope(service), ...waeBreakdownConditions(breakdown)]);
  return `SELECT ${select.join(", ")}\nFROM ${quoteIdentifier(scope.dataset)}\nWHERE ${where}\nGROUP BY ${groups.map((group) => WAE_GROUP_SQL[group.column]).join(", ")}\nORDER BY n DESC\nLIMIT ${limit}\nFORMAT JSON`;
}

// Analytics Engine rows in the lake rows' terms: whole counts, and null statistics where no point had a duration.
export function fromWaeRow(row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...row };
  for (const prefix of ["", "e"]) {
    for (const name of ["n", "errors"]) {
      const column = prefix === "e" && name === "n" ? "en" : `${prefix}${name}`;
      if (column in out) out[column] = Math.round(Number(out[column]) || 0);
    }
    if (!(`${prefix}dn` in out)) continue;
    if (!(Number(out[`${prefix}dn`]) > 0)) for (const name of ["p50", "p90", "p95", "p99", "avg"]) if (`${prefix}${name}` in out) out[`${prefix}${name}`] = null;
  }
  return out;
}

// The newest spans of the window, with what the service map needs to join them in the worker.
export function mapSpansSql(scope: LakeScope, limit: number): string {
  const select = [
    `"traceId"`,
    `"spanId"`,
    `"parentSpanId"`,
    `"service"`,
    `${KIND} AS "kind"`,
    `${SPAN_KIND_ATTR_SQL} AS "kindAttr"`,
    `${DURATION} AS "durationMs"`,
    `CASE WHEN ${IS_ERROR} THEN 1 ELSE 0 END AS "err"`,
    `${GROUP_SQL.targetType} AS "targetType"`,
    `${GROUP_SQL.target} AS "target"`,
    `${GROUP_SQL.system} AS "system"`,
    `${TS_MS} AS "tsMs"`,
    // The SDK's language (a resource attribute, copied onto every span at ingest): the map shows its logo.
    `${lakeValueSql({ kind: "attribute", key: "telemetry.sdk.language", type: "string" })} AS "language"`,
  ];
  const where = lakeWhere(scope, [IS_SPAN, `"spanId" IS NOT NULL`, `"traceId" IS NOT NULL`, `"service" IS NOT NULL`]);
  return `SELECT ${select.join(", ")}\nFROM ${FROM}\nWHERE ${where}\nORDER BY "timestamp" DESC\nLIMIT ${limit}`;
}

// ---------- metrics ----------

export const IS_METRIC = `"type" = 'metric'`;
const hasNum = (name: string) => `MAX(CASE WHEN array_has("numAttrNames", ${sqlString(name, "lake")}) THEN 1 ELSE 0 END)`;
const numAttr = (name: string) => lakeValueSql({ kind: "attribute", key: name, type: "number" });
const textAttr = (name: string) => lakeValueSql({ kind: "attribute", key: name, type: "string" });
export const MAX_METRICS = 500;

// One row per metric name and service, with the fields its points carry, to infer the OTLP type.
export function metricListSql(scope: LakeScope): string {
  const select = [
    `"metricName"`,
    `"service"`,
    `COUNT(*) AS "n"`,
    `MAX(${TS_MS}) AS "lastMs"`,
    `${hasNum("value")} AS "hasValue"`,
    `${hasNum("count")} AS "hasCount"`,
    `${hasNum("bucketCounts.0")} AS "hasBuckets"`,
    `${hasNum("scale")} AS "hasScale"`,
    `MAX(CASE WHEN strpos(array_to_string("numAttrNames", ','), 'quantiles.') > 0 THEN 1 ELSE 0 END) AS "hasQuantiles"`,
    `MAX(${numAttr("aggregationTemporality")}) AS "temporalityNum"`,
    `MAX(${textAttr("aggregationTemporality")}) AS "temporalityText"`,
    `MAX(${textAttr("isMonotonic")}) AS "monotonic"`,
    `MAX(${textAttr("unit")}) AS "unit"`,
  ];
  return `SELECT ${select.join(", ")}\nFROM ${FROM}\nWHERE ${lakeWhere(scope, [IS_METRIC, `"metricName" IS NOT NULL`])}\nGROUP BY "metricName", "service"\nORDER BY "lastMs" DESC\nLIMIT ${MAX_METRICS}`;
}

// A point's series is its service and string attributes: the identity a cumulative counter keeps
// between its points. SQL cannot tell a numeric attribute from the point's own numbers (the value, start time,
// bucket counts), so the numbers are read as they are and `seriesOf` adds the attributes among them.
const SERIES_KEY = `md5(concat_ws('|', COALESCE("service", ''), array_to_string("attrNames", ','), array_to_string("attrValues", ',')))`;

export function metricPointsSql(scope: LakeScope, metric: string, field: string, options: { group?: ResolvedKey; buckets: boolean; limit: number }): string {
  const select = [
    `${TS_MS} AS "tsMs"`,
    `${SERIES_KEY} AS "series"`,
    `${numAttr(field)} AS "value"`,
    `${numAttr("startTime")} AS "startMs"`,
    `${numAttr("aggregationTemporality")} AS "temporalityNum"`,
    `${textAttr("aggregationTemporality")} AS "temporalityText"`,
    `"numAttrNames"`,
    `"numAttrValues"`,
  ];
  if (options.group) select.push(`${lakeValueSql(options.group)} AS "g0"`);
  const presence = options.buckets ? `array_has("numAttrNames", 'bucketCounts.0')` : `array_has("numAttrNames", ${sqlString(field, "lake")})`;
  const where = lakeWhere(scope, [IS_METRIC, `"metricName" = ${sqlString(metric, "lake")}`, presence]);
  return `SELECT ${select.join(", ")}\nFROM ${FROM}\nWHERE ${where}\nORDER BY "timestamp" DESC\nLIMIT ${options.limit}`;
}
