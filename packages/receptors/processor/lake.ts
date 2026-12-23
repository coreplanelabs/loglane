import type { Entry } from "@loglane/telemetry/models";
import { obfuscateBlockedField } from "@loglane/telemetry/operations";
import { flatten } from "flat";
import { boundFixedFields, truncateUtf8, utf8Bytes } from "./fixed-fields";
import { releaseFields, spanFields } from "./span-fields";

export const MAX_EVENT_BYTES = 16 * 1024;
const MAX_ATTRIBUTE_VALUE_CHARS = 2048;
const MAX_ATTRIBUTE_NAME_CHARS = 256;

export const ERROR_LEVELS: ReadonlySet<string> = new Set(["error", "fatal", "critical"]);

// An error has an error message, an error level, or a 5xx status. The fast path's isError holds the same.
export function isErrorRow(row: Pick<TelemetryLakeRow, "error" | "level" | "statusCode">): boolean {
  return Boolean(row.error) || ERROR_LEVELS.has(String(row.level ?? "").toLowerCase()) || (row.statusCode ?? 0) >= 500;
}

export interface TelemetryLakeRow {
  workspaceId: string;
  dataset: string;
  type: string;
  timestamp: string;
  service?: string;
  level?: string;
  message?: string;
  error?: string;
  messageTemplate?: string;
  errorTemplate?: string;
  fingerprint?: string;
  issueId?: string;
  traceId?: string;
  spanId?: string;
  parentSpanId?: string;
  spanName?: string;
  transactionName?: string;
  requestId?: string;
  url?: string;
  path?: string;
  method?: string;
  metricName?: string;
  source?: string;
  insertId?: string;
  statusCode?: number;
  durationMs?: number;
  traceDurationMs?: number;
  // Worked out at ingest from the attributes (span-fields.ts), so queries read a column instead of
  // working them out per row. The span keys are written for every event, as $span.* reads them.
  kind?: string;
  route?: string;
  spanMethod?: string;
  targetType?: string;
  target?: string;
  system?: string;
  environment?: string;
  version?: string;
  isError: boolean;
  sampleInterval: number;
  startTime?: string;
  endTime?: string;
  attrNames: string[];
  attrValues: string[];
  numAttrNames: string[];
  numAttrValues: number[];
  truncated: boolean;
}

const ENTRY_FIELDS = new Set([
  "_timestamp",
  "_insertId",
  "_dataset",
  "_entrypoint",
  "_now",
  "_accountId",
  "_provider",
  "_account",
  "_region",
  "_type",
  "_fingerprint",
  "_issueId",
  "_requestId",
  "_traceId",
  "_spanId",
  "_parentSpanId",
  "_startTimeMs",
  "_endTimeMs",
  "_service",
  "_origin",
  "_path",
  "_method",
  "_logLevel",
  "_durationMs",
  "_coldStartMs",
  "_statusCode",
  "_traceDurationMs",
  "_error",
  "_message",
  "_messageField",
  "_spanName",
  "_cloudService",
  "_cost",
  "_messageTemplate",
  "_messageTemplateParams",
  "_errorTemplate",
  "_errorTemplateParams",
  "_url",
  "_metricName",
  "_stackId",
  "_customerSampleInterval",
  "_awsService",
  "_transactionName",
  "_transactionJSON",
  "_links",
  "_source",
  "_cpuTimeDurationMs",
  "_wallTimeDurationMs",
  "_parsed",
]);

const NUMBER_BYTES = 8;

function isoTime(ms: number | undefined): string | undefined {
  if (!ms || !Number.isFinite(ms)) return undefined;
  return new Date(ms).toISOString();
}

function positive(value: number | undefined): number | undefined {
  return value !== undefined && Number.isFinite(value) && value > 0 ? value : undefined;
}

function nonNegative(value: number | undefined): number | undefined {
  return value !== undefined && value !== null && Number.isFinite(value) && value >= 0 ? value : undefined;
}

class Budget {
  remaining = MAX_EVENT_BYTES;
  truncated = false;

  charge(size: number) {
    this.remaining -= size;
  }

  fixed<T extends string | number | undefined>(value: T): T {
    if (typeof value === "string") this.charge(utf8Bytes(value));
    else if (typeof value === "number") this.charge(NUMBER_BYTES);
    return value;
  }

  fits(size: number): boolean {
    if (size > this.remaining) {
      this.truncated = true;
      return false;
    }
    this.remaining -= size;
    return true;
  }
}

function attributeText(value: unknown): string | number | boolean | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") return value;
  return JSON.stringify(value);
}

export function redactedAttributes(entry: Entry, scrub = true): Record<string, string | number | boolean> {
  const nested: Record<string, unknown> = {};
  for (const key of Object.keys(entry)) {
    if (ENTRY_FIELDS.has(key)) continue;
    nested[key] = entry[key];
  }
  if (entry._source && typeof entry._source === "object") Object.assign(nested, entry._source);
  const flat: Record<string, string | number | boolean> = {};
  for (const [key, value] of Object.entries(flatten(nested, { safe: true }) as Record<string, unknown>)) {
    const text = attributeText(value);
    if (text !== undefined) flat[key] = text;
  }
  return obfuscateBlockedField(flat, scrub);
}

export function entryToLakeRow(params: { entry: Entry; workspaceId: string; dataset: string; scrub?: boolean }): TelemetryLakeRow {
  const { entry, workspaceId, dataset, scrub = true } = params;
  const budget = new Budget();
  const fixed = boundFixedFields(entry);
  budget.truncated = fixed.truncated;
  const timestamp = isoTime(entry._timestamp) ?? new Date().toISOString();
  const sampleInterval = Math.max(1, Math.round(entry._customerSampleInterval || 1));
  budget.charge(utf8Bytes(workspaceId) + utf8Bytes(dataset) + utf8Bytes(timestamp) + NUMBER_BYTES + 1);
  const text = (value: string | undefined) => budget.fixed(value);
  const row: TelemetryLakeRow = {
    workspaceId,
    dataset,
    type: budget.fixed(fixed.type),
    timestamp,
    service: text(fixed.service),
    level: text(fixed.level),
    fingerprint: text(fixed.fingerprint),
    issueId: text(fixed.issueId),
    traceId: text(fixed.traceId),
    spanId: text(fixed.spanId),
    parentSpanId: text(fixed.parentSpanId),
    requestId: text(fixed.requestId),
    method: text(fixed.method),
    metricName: text(fixed.metricName),
    insertId: text(fixed.insertId),
    statusCode: budget.fixed(positive(entry._statusCode)),
    durationMs: budget.fixed(nonNegative(entry._durationMs)),
    traceDurationMs: budget.fixed(nonNegative(entry._traceDurationMs)),
    sampleInterval,
    startTime: text(isoTime(entry._startTimeMs)),
    endTime: text(isoTime(entry._endTimeMs)),
    message: text(fixed.message),
    error: text(fixed.error),
    messageTemplate: text(fixed.messageTemplate),
    errorTemplate: text(fixed.errorTemplate),
    spanName: text(fixed.spanName),
    transactionName: text(fixed.transactionName),
    url: text(fixed.url),
    path: text(fixed.path),
    isError: false,
    attrNames: [],
    attrValues: [],
    numAttrNames: [],
    numAttrValues: [],
    truncated: false,
  };

  const attributes = redactedAttributes(entry, scrub);
  // The derived columns are read from every string attribute, before the budget drops any, and charged first.
  const strings = new Map<string, string>();
  for (const [name, value] of Object.entries(attributes)) if (typeof value !== "number" && !strings.has(name)) strings.set(name, String(value));
  const span = spanFields({ attrNames: [...strings.keys()], attrValues: [...strings.values()], parentSpanId: row.parentSpanId, path: row.path, method: row.method });
  const release = releaseFields(strings);
  row.kind = text(span.kind);
  row.route = text(span.route);
  row.spanMethod = text(span.method);
  row.targetType = text(span.targetType);
  row.target = text(span.target);
  row.system = text(span.system);
  row.environment = text(release.environment);
  row.version = text(release.version);
  row.isError = isErrorRow(row);
  budget.charge(1);

  for (const [rawName, value] of Object.entries(attributes)) {
    const name = rawName.slice(0, MAX_ATTRIBUTE_NAME_CHARS);
    if (name.length !== rawName.length) budget.truncated = true;
    if (typeof value === "number") {
      if (!Number.isFinite(value) || !budget.fits(utf8Bytes(name) + NUMBER_BYTES)) continue;
      row.numAttrNames.push(name);
      row.numAttrValues.push(value);
      continue;
    }
    const text = String(value);
    const kept = text.length > MAX_ATTRIBUTE_VALUE_CHARS ? text.slice(0, MAX_ATTRIBUTE_VALUE_CHARS) : text;
    if (kept.length !== text.length) budget.truncated = true;
    if (!budget.fits(utf8Bytes(name) + utf8Bytes(kept))) continue;
    row.attrNames.push(name);
    row.attrValues.push(kept);
  }

  if (typeof entry._source === "string") {
    const kept = truncateUtf8(entry._source, Math.max(0, budget.remaining));
    if (kept.length !== entry._source.length) budget.truncated = true;
    if (kept) {
      budget.charge(utf8Bytes(kept));
      row.source = kept;
    }
  }

  row.truncated = budget.truncated;
  return row;
}
