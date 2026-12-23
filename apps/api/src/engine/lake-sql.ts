import { LAKE_INGEST_COLUMN, LAKE_TABLE_ADDRESS } from "@loglane/basin-sql";
import { AUDIT_DATASET } from "@loglane/telemetry/datasets";
import type { AlignedBuckets } from "@loglane/core/bucketing";
import { HAVING_COMPARATORS, havingIndex, LAKE_COUNT, lakeAggregateSql, orderIndex } from "./aggregates";
import { lakeBucketSql } from "./buckets";
import { lakePresenceSql, lakeValueSql, resolveKey, type ResolvedKey, valueTypeOf } from "./fields";
import { lakeFiltersSql, lakeNeedleSql } from "./filters";
import { isoTimestamp, quoteIdentifier, sqlNumber, sqlString, workspaceClause } from "./sql";
import type { Calculation, FilterNode, GroupBy, Having, Needle, OrderBy, Timeframe } from "@loglane/telemetry/query";

const FROM = LAKE_TABLE_ADDRESS;
export const LAKE_FROM = FROM;

// The receivers accept an event time up to two days before or after the time they receive the
// event (`isTimestampValid` in @loglane/telemetry), and the store stamps its write time a little
// after receipt. The write-time bounds only prune partitions; the exact bound is on the event time.
export const EVENT_TIME_SKEW_MS = 2 * 24 * 60 * 60_000;
export const INGEST_MARGIN_MS = 10 * 60_000;

export function writeTimeWindow(timeframe: Timeframe): Timeframe {
  return { from: timeframe.from - EVENT_TIME_SKEW_MS - INGEST_MARGIN_MS, to: timeframe.to + EVENT_TIME_SKEW_MS + INGEST_MARGIN_MS };
}

export type LakeScope = {
  // The workspace whose events are read: always the first clause of the WHERE.
  workspaceId: string;
  timeframe: Timeframe;
  datasets?: string[];
  filters?: FilterNode[];
  filterCombination?: "and" | "or";
  needle?: Needle;
};

function timestampLiteral(ms: number): string {
  return `CAST(${sqlString(isoTimestamp(ms), "lake")} AS TIMESTAMP)`;
}

export function epochMsSql(column: string): string {
  return `CAST(date_part('epoch', ${column}) * 1000 AS BIGINT)`;
}

const TIMESTAMP_MS = epochMsSql(`"timestamp"`);

export function lakeWhere(scope: LakeScope, extra: string[] = []): string {
  const { from, to } = scope.timeframe;
  const written = writeTimeWindow(scope.timeframe);
  const clauses = [
    workspaceClause(scope.workspaceId, "lake"),
    `${LAKE_INGEST_COLUMN} >= ${timestampLiteral(written.from)}`,
    `${LAKE_INGEST_COLUMN} < ${timestampLiteral(written.to)}`,
    `"timestamp" >= ${timestampLiteral(from)}`,
    `"timestamp" < ${timestampLiteral(to)}`,
  ];
  // A query over every dataset leaves out the audit trail, which is read by naming it.
  if (scope.datasets?.length) clauses.push(`"dataset" IN (${scope.datasets.map((dataset) => sqlString(dataset, "lake")).join(", ")})`);
  else clauses.push(`"dataset" != ${sqlString(AUDIT_DATASET, "lake")}`);
  const filters = lakeFiltersSql(scope.filters, scope.filterCombination);
  if (filters) clauses.push(filters);
  if (scope.needle) clauses.push(lakeNeedleSql(scope.needle));
  clauses.push(...extra);
  return clauses.join("\n  AND ");
}

export const EVENT_COLUMNS = [
  "dataset",
  "type",
  "service",
  "level",
  "message",
  "error",
  "messageTemplate",
  "errorTemplate",
  "fingerprint",
  "issueId",
  "traceId",
  "spanId",
  "parentSpanId",
  "spanName",
  "transactionName",
  "requestId",
  "url",
  "path",
  "method",
  "metricName",
  "source",
  "insertId",
  "statusCode",
  "durationMs",
  "traceDurationMs",
  "kind",
  "route",
  "spanMethod",
  "targetType",
  "target",
  "system",
  "environment",
  "version",
  "isError",
  "attrNames",
  "attrValues",
  "numAttrNames",
  "numAttrValues",
  "truncated",
] as const;

const TIE_FIELDS = ["dataset", "type", "service", "level", "message", "error", "source", "traceId"].map(quoteIdentifier).join(", ");

// The event id after the timestamp. It orders events that share a millisecond, so a page
// boundary inside that millisecond loses no event.
export const EVENT_TIE_KEY = `COALESCE("insertId", "spanId", md5(concat_ws('|', ${TIE_FIELDS})))`;

const EVENT_SELECT = [
  ...EVENT_COLUMNS.map(quoteIdentifier),
  `${TIMESTAMP_MS} AS "tsMs"`,
  `${EVENT_TIE_KEY} AS "tieKey"`,
  `${epochMsSql(`"startTime"`)} AS "startTimeMs"`,
  `${epochMsSql(`"endTime"`)} AS "endTimeMs"`,
].join(", ");

export type EventCursor = { ms: number; key?: string; direction: "next" | "prev" };

export function afterCursorSql(cursor: EventCursor, msSql: string, keySql: string): string {
  const comparator = cursor.direction === "prev" ? ">" : "<";
  const ms = sqlNumber(cursor.ms);
  if (cursor.key === undefined) return `${msSql} ${comparator} ${ms}`;
  return `(${msSql} ${comparator} ${ms} OR (${msSql} = ${ms} AND ${keySql} ${comparator} ${sqlString(cursor.key, "lake")}))`;
}

export function lakeEventsSql(scope: LakeScope, limit: number, cursor?: EventCursor, extra: string[] = []): string {
  const bound = cursor
    ? [
        cursor.direction === "prev" ? `"timestamp" >= ${timestampLiteral(cursor.ms)}` : `"timestamp" < ${timestampLiteral(cursor.ms + 1)}`,
        afterCursorSql(cursor, TIMESTAMP_MS, EVENT_TIE_KEY),
      ]
    : [];
  const order = cursor?.direction === "prev" ? "ASC" : "DESC";
  return `SELECT ${EVENT_SELECT}\nFROM ${FROM}\nWHERE ${lakeWhere(scope, [...bound, ...extra])}\nORDER BY "tsMs" ${order}, "tieKey" ${order}\nLIMIT ${limit}`;
}

// A pseudo-random sample: ordering by a hash of the event id spreads it over the whole window, where the
// newest events would crowd into its end. Outliers compare such samples.
export function lakeSampleSql(scope: LakeScope, limit: number, extra: string[] = []): string {
  return `SELECT ${EVENT_SELECT}\nFROM ${FROM}\nWHERE ${lakeWhere(scope, extra)}\nORDER BY md5(${EVENT_TIE_KEY})\nLIMIT ${limit}`;
}

export function lakeTimeRangeSql(from: number, to: number): string {
  return `("timestamp" >= ${timestampLiteral(from)} AND "timestamp" < ${timestampLiteral(to)})`;
}

export function lakeCountSeriesSql(scope: LakeScope, plan: AlignedBuckets): string {
  return `SELECT ${lakeBucketSql(plan)} AS "bucket", ${LAKE_COUNT} AS "n", COUNT(*) AS "r"\nFROM ${FROM}\nWHERE ${lakeWhere(scope)}\nGROUP BY "bucket"\nORDER BY "bucket"\nLIMIT ${plan.count}`;
}

export type GroupTuple = Array<string | number | boolean | null>;

export function groupMatchSql(expressions: Array<{ sql: string; numeric: boolean }>, tuples: GroupTuple[], dialect: "lake" | "wae"): string {
  const alternatives = tuples.map((tuple) => {
    const parts = expressions.map((expression, i) => {
      const value = tuple[i];
      if (value === null || value === undefined) {
        if (dialect === "lake") return `${expression.sql} IS NULL`;
        return expression.numeric ? `${expression.sql} < 0` : `${expression.sql} = ''`;
      }
      return `${expression.sql} = ${expression.numeric ? sqlNumber(value) : sqlString(String(value), dialect)}`;
    });
    return `(${parts.join(" AND ")})`;
  });
  return `(${alternatives.join(" OR ")})`;
}

export function lakeGroupExpressions(groupBys: GroupBy[] | undefined): Array<{ sql: string; numeric: boolean }> {
  return (groupBys ?? []).map((groupBy) => {
    const resolved = resolveKey(groupBy.value, groupBy.type);
    return { sql: lakeValueSql(resolved), numeric: valueTypeOf(resolved) === "number" };
  });
}

export type CalculationShape = {
  calculations: Calculation[];
  groupBys?: GroupBy[];
  havings?: Having[];
  orderBy?: OrderBy;
  limit: number;
};

export function lakeCalculationSql(scope: LakeScope, shape: CalculationShape, series?: { plan: AlignedBuckets; groups: GroupTuple[] }): string {
  const groups = lakeGroupExpressions(shape.groupBys);
  const aggregates = shape.calculations.map(lakeAggregateSql);
  const select = [
    ...(series ? [`${lakeBucketSql(series.plan)} AS "bucket"`] : []),
    ...groups.map((group, i) => `${group.sql} AS "g${i}"`),
    ...aggregates.map((aggregate, i) => `${aggregate} AS "c${i}"`),
    `${LAKE_COUNT} AS "n"`,
    `COUNT(*) AS "r"`,
  ];
  const groupColumns = [...(series ? [`"bucket"`] : []), ...groups.map((_, i) => `"g${i}"`)];
  const extra = series && groups.length > 0 && series.groups.length > 0 ? [groupMatchSql(groups, series.groups, "lake")] : [];
  const lines = [`SELECT ${select.join(", ")}`, `FROM ${FROM}`, `WHERE ${lakeWhere(scope, extra)}`];
  if (groupColumns.length) lines.push(`GROUP BY ${groupColumns.join(", ")}`);
  if (!series && groups.length && shape.havings?.length) {
    lines.push(
      `HAVING ${shape.havings.map((having) => `${aggregates[havingIndex(having, shape.calculations)]} ${HAVING_COMPARATORS[having.operation]} ${sqlNumber(having.value)}`).join(" AND ")}`,
    );
  }
  if (series) {
    lines.push(`ORDER BY "bucket"`);
    lines.push(`LIMIT ${series.plan.count * Math.max(1, series.groups.length)}`);
  } else if (groups.length) {
    const order = orderIndex(shape.orderBy, shape.calculations);
    lines.push(`ORDER BY "c${order}" ${shape.orderBy?.order === "asc" ? "ASC" : "DESC"}`);
    lines.push(`LIMIT ${shape.limit}`);
  }
  return lines.join("\n");
}

export function lakeTraceIdsSql(scope: LakeScope, limit: number, cursor?: EventCursor): string {
  const having = cursor ? `\nHAVING ${afterCursorSql(cursor, `MAX(${TIMESTAMP_MS})`, `"traceId"`)}` : "";
  const order = cursor?.direction === "prev" ? "ASC" : "DESC";
  return `SELECT "traceId", MAX(${TIMESTAMP_MS}) AS "lastMs"\nFROM ${FROM}\nWHERE ${lakeWhere(scope, [`"traceId" IS NOT NULL`])}\nGROUP BY "traceId"${having}\nORDER BY "lastMs" ${order}, "traceId" ${order}\nLIMIT ${limit}`;
}

export function lakeTraceCursorSql(scope: LakeScope, traceId: string): string {
  return `SELECT MAX(${TIMESTAMP_MS}) AS "lastMs"\nFROM ${FROM}\nWHERE ${lakeWhere(scope, [`"traceId" = ${sqlString(traceId, "lake")}`])}`;
}

const FAILURE = `COALESCE("errorTemplate", "error", CASE WHEN "statusCode" >= 500 THEN concat('HTTP ', CAST("statusCode" AS VARCHAR)) END, CASE WHEN lower("level") IN ('error', 'fatal', 'critical') THEN COALESCE("message", "level") END)`;

const IS_ROOT = `("parentSpanId" IS NULL OR "parentSpanId" = '')`;

export const TRACE_SUMMARY_ROW_LIMIT = 10_000;

export function lakeTraceSummariesSql(scope: LakeScope, traceIds: string[]): string {
  const select = [
    `"traceId"`,
    `"service"`,
    `${FAILURE} AS "err"`,
    `SUM(CASE WHEN "type" = 'span' THEN 1 ELSE 0 END) AS "spans"`,
    `MIN(${epochMsSql(`COALESCE("startTime", "timestamp")`)}) AS "startMs"`,
    `MAX(${epochMsSql(`COALESCE("endTime", "timestamp")`)}) AS "endMs"`,
    `MAX(CASE WHEN ${IS_ROOT} THEN "spanName" END) AS "rootSpanName"`,
    `MAX(CASE WHEN ${IS_ROOT} THEN "transactionName" END) AS "rootTransactionName"`,
  ];
  const base: LakeScope = { workspaceId: scope.workspaceId, timeframe: scope.timeframe, datasets: scope.datasets };
  const ids = `"traceId" IN (${traceIds.map((id) => sqlString(id, "lake")).join(", ")})`;
  return `SELECT ${select.join(", ")}\nFROM ${FROM}\nWHERE ${lakeWhere(base, [ids])}\nGROUP BY "traceId", "service", "err"\nLIMIT ${TRACE_SUMMARY_ROW_LIMIT}`;
}

export function lakeRequestIdsSql(scope: LakeScope, limit: number): string {
  return `SELECT "requestId", MAX(${TIMESTAMP_MS}) AS "lastMs"\nFROM ${FROM}\nWHERE ${lakeWhere(scope, [`"requestId" IS NOT NULL`])}\nGROUP BY "requestId"\nORDER BY "lastMs" DESC\nLIMIT ${limit}`;
}

export function lakeInvocationEventsSql(scope: LakeScope, requestIds: string[], limit: number): string {
  const base: LakeScope = { workspaceId: scope.workspaceId, timeframe: scope.timeframe, datasets: scope.datasets };
  return lakeEventsSql(base, limit, undefined, [`"requestId" IN (${requestIds.map((id) => sqlString(id, "lake")).join(", ")})`]);
}

const PATTERN = `COALESCE("messageTemplate", "errorTemplate")`;
// Which column the pattern came from, so a pattern can be turned back into a filter on that column.
const PATTERN_FIELD = `(CASE WHEN "messageTemplate" IS NOT NULL THEN 'messageTemplate' ELSE 'errorTemplate' END)`;

export function lakePatternsSql(scope: LakeScope, limit: number): string {
  return `SELECT ${PATTERN} AS "pattern", ${PATTERN_FIELD} AS "field", "service", ${LAKE_COUNT} AS "n"\nFROM ${FROM}\nWHERE ${lakeWhere(scope, [`${PATTERN} IS NOT NULL`])}\nGROUP BY "pattern", "field", "service"\nORDER BY "n" DESC\nLIMIT ${limit}`;
}

export function lakePatternSeriesSql(scope: LakeScope, plan: AlignedBuckets, templates: Array<{ template: string; field: string; service: string | null }>): string {
  const match = groupMatchSql(
    [
      { sql: PATTERN, numeric: false },
      { sql: PATTERN_FIELD, numeric: false },
      { sql: `"service"`, numeric: false },
    ],
    templates.map((t) => [t.template, t.field, t.service]),
    "lake",
  );
  return `SELECT ${lakeBucketSql(plan)} AS "bucket", ${PATTERN} AS "pattern", ${PATTERN_FIELD} AS "field", "service", ${LAKE_COUNT} AS "n"\nFROM ${FROM}\nWHERE ${lakeWhere(scope, [match])}\nGROUP BY "bucket", "pattern", "field", "service"\nORDER BY "bucket"\nLIMIT ${plan.count * templates.length}`;
}

export const FIXED_PRESENCE_COLUMNS = [
  "type",
  "service",
  "level",
  "message",
  "error",
  "messageTemplate",
  "errorTemplate",
  "fingerprint",
  "issueId",
  "traceId",
  "spanId",
  "parentSpanId",
  "spanName",
  "transactionName",
  "requestId",
  "url",
  "path",
  "method",
  "metricName",
  "environment",
  "version",
  "isError",
  "statusCode",
  "durationMs",
  "traceDurationMs",
] as const;

// Basin SQL has no reliable way to explode the name lists into rows, so the key listing reads the
// name lists of the newest rows and folds them in the worker.
export function lakeKeysSampleSql(scope: LakeScope, sampleSize: number): string {
  const select = [
    `"attrNames"`,
    `"numAttrNames"`,
    `${TIMESTAMP_MS} AS "tsMs"`,
    ...FIXED_PRESENCE_COLUMNS.map((column) => `CASE WHEN ${quoteIdentifier(column)} IS NULL THEN 0 ELSE 1 END AS ${quoteIdentifier(`has_${column}`)}`),
  ];
  return `SELECT ${select.join(", ")}\nFROM ${FROM}\nWHERE ${lakeWhere(scope)}\nORDER BY "timestamp" DESC\nLIMIT ${sampleSize}`;
}

export function lakeValuesSql(scope: LakeScope, resolved: ResolvedKey, needle: Needle | undefined, limit: number): string {
  const value = lakeValueSql(resolved);
  const extra = [lakePresenceSql(resolved)];
  if (needle) {
    const text = valueTypeOf(resolved) === "number" ? `CAST(${value} AS VARCHAR)` : value;
    const matchCase = needle.matchCase ?? false;
    if (needle.isRegex) extra.push(`regexp_like(${text}, ${sqlString(needle.value, "lake")}${matchCase ? "" : ", 'i'"})`);
    else if (matchCase) extra.push(`strpos(${text}, ${sqlString(needle.value, "lake")}) > 0`);
    else extra.push(`strpos(lower(${text}), ${sqlString(needle.value.toLowerCase(), "lake")}) > 0`);
  }
  return `SELECT "dataset", ${value} AS "value", ${LAKE_COUNT} AS "n"\nFROM ${FROM}\nWHERE ${lakeWhere({ ...scope, needle: undefined }, extra)}\nGROUP BY "dataset", "value"\nORDER BY "n" DESC\nLIMIT ${limit}`;
}
