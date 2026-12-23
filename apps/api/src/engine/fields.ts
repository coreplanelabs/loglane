import {
  FAST_PATH_ABSENT,
  FAST_PATH_ABSENT_VALUE,
  FAST_PATH_BLOBS,
  FAST_PATH_COLUMNS_SINCE,
  FAST_PATH_DOUBLES,
  type FastPathBlob,
  type FastPathDouble,
} from "@loglane/receptors/processor/fast-path";
import { Exception } from "@loglane/core";
import { assertKey, quoteIdentifier, sqlString } from "./sql";
import type { ValueType } from "@loglane/telemetry/query";

export const METADATA_PREFIX = "$metadata.";

// `sql`: how the lake reads it, when not the bare column.
type FixedField = { name: string; column: string; valueType: "string" | "number"; sql?: string };

const STRING_FIELDS = [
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
] as const;

export const FIXED_FIELDS: readonly FixedField[] = [
  ...STRING_FIELDS.map((name): FixedField => ({ name, column: name, valueType: "string" })),
  { name: "statusCode", column: "statusCode", valueType: "number" },
  { name: "duration", column: "durationMs", valueType: "number" },
  { name: "traceDuration", column: "traceDurationMs", valueType: "number" },
  // A boolean column, read as the text a boolean attribute is stored as, so `= true` filters the same way.
  { name: "isError", column: "isError", valueType: "string", sql: `CASE WHEN "isError" THEN 'true' WHEN NOT "isError" THEN 'false' END` },
];

const FIXED_BY_NAME = new Map(FIXED_FIELDS.map((field) => [field.name, field]));
const DATASET_FIELD: FixedField = { name: "dataset", column: "dataset", valueType: "string" };

// Only the Analytics Engine columns that hold the same value as the lake column of that name. `requestId`
// is not one: its blob now holds the span system, so request ids are read from the lake.
const WAE_STRING_COLUMNS: Partial<Record<string, FastPathBlob>> = {
  dataset: "dataset",
  type: "type",
  service: "service",
  level: "level",
  message: "message",
  error: "error",
  spanName: "spanName",
  path: "path",
  traceId: "traceId",
  spanId: "spanId",
  parentSpanId: "parentSpanId",
  metricName: "metricName",
  method: "method",
  fingerprint: "fingerprint",
};
const WAE_NUMBER_COLUMNS: Partial<Record<string, FastPathDouble>> = {
  duration: "durationMs",
  statusCode: "statusCode",
  traceDuration: "traceDurationMs",
};
// The derived span keys, worked out at ingest the way DERIVED_FIELDS works them out on the lake
// (packages/receptors/processor/span-fields.ts).
const WAE_DERIVED_COLUMNS: Partial<Record<string, FastPathBlob>> = {
  kind: "kind",
  route: "route",
  method: "spanMethod",
  targetType: "targetType",
  target: "target",
  system: "system",
};
// A metric's numeric `value` attribute, which gauges and sums carry.
const WAE_NUMBER_ATTRIBUTES: Partial<Record<string, FastPathDouble>> = { value: "metricValue" };

export function waeBlob(name: FastPathBlob): string {
  return `blob${FAST_PATH_BLOBS.indexOf(name) + 1}`;
}

export function waeDouble(name: FastPathDouble): string {
  return `double${FAST_PATH_DOUBLES.indexOf(name) + 1}`;
}

export type ResolvedKey =
  | { kind: "fixed"; key: string; field: FixedField }
  | { kind: "attribute"; key: string; type: ValueType }
  | { kind: "derived"; key: string; field: DerivedField };

export const SPAN_PREFIX = "$span.";

type DerivedField = { name: string; sql: string; valueType: "string" };

const attr = (name: string) => `"attrValues"[CAST(array_position("attrNames", ${sqlString(name, "lake")}) AS BIGINT)]`;

// The span kind an SDK wrote, or NULL: the service map trusts only a written kind to reject an edge.
const KIND_TEXT = `replace(lower(COALESCE(${attr("kind")}, ${attr("span.kind")})), 'span_kind_', '')`;
export const SPAN_KIND_ATTR_SQL = KIND_TEXT;

// Keys worked out at ingest from OpenTelemetry's semantic conventions (packages/receptors/processor/span-fields.ts)
// and stored as lake columns, for the services views and for Explore links that reproduce them. Ingest writes the
// same values to Analytics Engine (WAE_DERIVED_COLUMNS).
export const DERIVED_FIELDS: readonly DerivedField[] = [
  { name: "kind", sql: `"kind"`, valueType: "string" },
  { name: "route", sql: `"route"`, valueType: "string" },
  { name: "method", sql: `"spanMethod"`, valueType: "string" },
  { name: "targetType", sql: `"targetType"`, valueType: "string" },
  { name: "target", sql: `"target"`, valueType: "string" },
  { name: "system", sql: `"system"`, valueType: "string" },
];
const DERIVED_BY_NAME = new Map(DERIVED_FIELDS.map((field) => [field.name, field]));

export function derivedSql(name: string): string {
  const field = DERIVED_BY_NAME.get(name);
  if (!field) throw new Exception("Derived span key is not known", 500, { name });
  return field.sql;
}

export function resolveKey(key: string, type: ValueType | undefined): ResolvedKey {
  assertKey(key);
  if (key === "dataset") return { kind: "fixed", key, field: DATASET_FIELD };
  if (key.startsWith(METADATA_PREFIX)) {
    const field = FIXED_BY_NAME.get(key.slice(METADATA_PREFIX.length));
    if (!field) {
      throw new Exception("Telemetry metadata key is not known", 400, {
        key,
        guidance: `Use one of ${FIXED_FIELDS.map((f) => `${METADATA_PREFIX}${f.name}`).join(", ")}, or a customer attribute key.`,
      });
    }
    return { kind: "fixed", key, field };
  }
  if (key.startsWith(SPAN_PREFIX)) {
    const field = DERIVED_BY_NAME.get(key.slice(SPAN_PREFIX.length));
    if (!field) {
      throw new Exception("Telemetry span key is not known", 400, {
        key,
        guidance: `Use one of ${DERIVED_FIELDS.map((f) => `${SPAN_PREFIX}${f.name}`).join(", ")}.`,
      });
    }
    return { kind: "derived", key, field };
  }
  return { kind: "attribute", key, type: type ?? "string" };
}

export function valueTypeOf(resolved: ResolvedKey): ValueType {
  return resolved.kind === "attribute" ? resolved.type : resolved.field.valueType;
}

export function lakeValueSql(resolved: ResolvedKey): string {
  if (resolved.kind === "fixed") return resolved.field.sql ?? quoteIdentifier(resolved.field.column);
  if (resolved.kind === "derived") return resolved.field.sql;
  const literal = sqlString(resolved.key, "lake");
  if (resolved.type === "number") return `"numAttrValues"[CAST(array_position("numAttrNames", ${literal}) AS BIGINT)]`;
  return `"attrValues"[CAST(array_position("attrNames", ${literal}) AS BIGINT)]`;
}

export function lakePresenceSql(resolved: ResolvedKey): string {
  if (resolved.kind === "fixed") return `${quoteIdentifier(resolved.field.column)} IS NOT NULL`;
  if (resolved.kind === "derived") return `${resolved.field.sql} IS NOT NULL`;
  const literal = sqlString(resolved.key, "lake");
  return resolved.type === "number" ? `array_has("numAttrNames", ${literal})` : `array_has("attrNames", ${literal})`;
}

// `since`: the column holds its value only in points written from then on; a window that starts earlier
// reads the lake. `signed`: the double can be negative, so its absence is a sentinel, not a negative value.
export type WaeColumn = { column: string; valueType: "string" | "number"; since?: number; signed?: boolean };

const blobColumn = (name: FastPathBlob): WaeColumn => ({ column: waeBlob(name), valueType: "string", since: FAST_PATH_COLUMNS_SINCE[name] });
const doubleColumn = (name: FastPathDouble, signed = false): WaeColumn => ({
  column: waeDouble(name),
  valueType: "number",
  since: FAST_PATH_COLUMNS_SINCE[name],
  ...(signed ? { signed } : {}),
});

export function waeColumn(resolved: ResolvedKey): WaeColumn | null {
  if (resolved.kind === "derived") {
    const blob = WAE_DERIVED_COLUMNS[resolved.field.name];
    return blob ? blobColumn(blob) : null;
  }
  if (resolved.kind === "attribute") {
    const double = resolved.type === "number" ? WAE_NUMBER_ATTRIBUTES[resolved.key] : undefined;
    return double ? doubleColumn(double, true) : null;
  }
  const blob = WAE_STRING_COLUMNS[resolved.field.name];
  if (blob) return blobColumn(blob);
  const double = WAE_NUMBER_COLUMNS[resolved.field.name];
  if (double) return doubleColumn(double);
  return null;
}

// Whether Analytics Engine holds the column over a window starting at `from`.
export function waeHolds(column: WaeColumn | null, from: number): column is WaeColumn {
  return column !== null && (column.since === undefined || from >= column.since);
}

// Analytics Engine has no NULL: an absent field is an empty blob, or a double that holds
// FAST_PATH_ABSENT (FAST_PATH_ABSENT_VALUE for one that can be negative). Every other present double is zero or more.
export function waePresenceSql(column: WaeColumn): string {
  if (column.signed) return `${column.column} > ${FAST_PATH_ABSENT_VALUE}`;
  return column.valueType === "number" ? `${column.column} >= 0` : `${column.column} != ''`;
}

export function waeAbsenceSql(column: WaeColumn): string {
  if (column.signed) return `${column.column} <= ${FAST_PATH_ABSENT_VALUE}`;
  return column.valueType === "number" ? `${column.column} = ${FAST_PATH_ABSENT}` : `${column.column} = ''`;
}
