import { METADATA_PREFIX } from "./fields";
import type { EventMetadata, GroupBy, TelemetryEvent, ValueType } from "@loglane/telemetry/query";

type Row = Record<string, unknown>;

export function toNumber(value: unknown): number | undefined {
  if (value === null || value === undefined || value === "") return undefined;
  const number = typeof value === "number" ? value : Number(value);
  return Number.isFinite(number) ? number : undefined;
}

function toText(value: unknown): string | undefined {
  if (value === null || value === undefined) return undefined;
  const text = String(value);
  return text === "" ? undefined : text;
}

export function toList(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  if (typeof value === "string" && value.startsWith("[")) {
    try {
      const parsed: unknown = JSON.parse(value);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

function toBool(value: unknown): boolean | undefined {
  if (value === null || value === undefined) return undefined;
  if (typeof value === "boolean") return value;
  return value === "true" || value === 1 || value === "1";
}

// FNV-1a: a stable, short tiebreak for rows that carry neither an insert id nor a span id.
export function stableHash(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

const TEXT_METADATA = [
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

export function lakeRowToEvent(row: Row): TelemetryEvent {
  const timestamp = toNumber(row.tsMs) ?? 0;
  const source: Record<string, string | number | boolean> = {};
  const names = toList(row.attrNames);
  const values = toList(row.attrValues);
  names.forEach((name, i) => {
    const value = values[i];
    if (typeof name === "string" && value !== null && value !== undefined) source[name] = String(value);
  });
  const numNames = toList(row.numAttrNames);
  const numValues = toList(row.numAttrValues);
  numNames.forEach((name, i) => {
    const value = toNumber(numValues[i]);
    if (typeof name === "string" && value !== undefined) source[name] = value;
  });
  if (Object.keys(source).length === 0) {
    const text = toText(row.source) ?? toText(row.message);
    if (text !== undefined) source.message = text;
  }

  const metadata: Omit<EventMetadata, "id"> = {};
  for (const name of TEXT_METADATA) {
    const value = toText(row[name]);
    if (value !== undefined) metadata[name] = value;
  }
  const statusCode = toNumber(row.statusCode);
  if (statusCode !== undefined) metadata.statusCode = statusCode;
  const duration = toNumber(row.durationMs);
  if (duration !== undefined) metadata.duration = duration;
  const traceDuration = toNumber(row.traceDurationMs);
  if (traceDuration !== undefined) metadata.traceDuration = traceDuration;
  const startTime = toNumber(row.startTimeMs);
  if (startTime !== undefined) metadata.startTime = startTime;
  const endTime = toNumber(row.endTimeMs);
  if (endTime !== undefined) metadata.endTime = endTime;
  if (row.isError !== null && row.isError !== undefined) metadata.isError = toBool(row.isError);
  const truncated = toBool(row.truncated);
  if (truncated) metadata.truncated = true;

  const tiebreak = toText(row.tieKey) ?? toText(row.insertId) ?? metadata.spanId ?? stableHash(JSON.stringify([toText(row.dataset), metadata, source]));
  return {
    $metadata: { id: `${timestamp}:${tiebreak}`, ...metadata },
    dataset: toText(row.dataset) ?? "",
    timestamp,
    source,
  };
}

export function parseEventCursor(offset: string | undefined): { ms: number; key?: string } | undefined {
  if (!offset) return undefined;
  const separator = offset.indexOf(":");
  const ms = Number(separator < 0 ? offset : offset.slice(0, separator));
  if (!Number.isFinite(ms)) return undefined;
  const key = separator < 0 ? "" : offset.slice(separator + 1);
  return key ? { ms, key } : { ms };
}

export function eventFields(events: TelemetryEvent[]): Array<{ key: string; type: ValueType }> {
  const fields = new Map<string, ValueType>();
  for (const event of events) {
    if (event.dataset) fields.set("dataset", "string");
    for (const [name, value] of Object.entries(event.$metadata)) {
      if (name === "id" || value === undefined) continue;
      fields.set(`${METADATA_PREFIX}${name}`, typeof value === "number" ? "number" : typeof value === "boolean" ? "boolean" : "string");
    }
    for (const [name, value] of Object.entries(event.source)) {
      if (!fields.has(name)) fields.set(name, typeof value === "number" ? "number" : "string");
    }
  }
  return [...fields].map(([key, type]) => ({ key, type })).sort((a, b) => a.key.localeCompare(b.key));
}

export function groupValue(value: unknown, type: ValueType): string | number | boolean {
  if (value === null || value === undefined) return "";
  if (type === "number") return toNumber(value) ?? "";
  if (type === "boolean") return value === true || value === "true";
  return String(value);
}

export function groupTupleOf(row: Row, groupBys: GroupBy[]): Array<string | number | boolean | null> {
  return groupBys.map((_, i) => {
    const value = row[`g${i}`];
    return value === null || value === undefined ? null : (value as string | number | boolean);
  });
}

export function groupsOf(row: Row, groupBys: GroupBy[]): Array<{ key: string; value: string | number | boolean }> {
  return groupBys.map((groupBy, i) => ({ key: groupBy.value, value: groupValue(row[`g${i}`], groupBy.type) }));
}

export function groupKeyOf(row: Row, groupBys: GroupBy[]): string {
  return JSON.stringify(groupBys.map((_, i) => row[`g${i}`] ?? null));
}
