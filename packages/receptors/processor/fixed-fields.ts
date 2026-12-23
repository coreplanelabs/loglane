import type { Entry } from "@loglane/telemetry/models";

export const FIXED_ID_BYTES = 256;
export const FIXED_NAME_BYTES = 512;
export const FIXED_TEMPLATE_BYTES = 1024;
export const FIXED_TEXT_BYTES = 3072;

const encoder = new TextEncoder();

export function utf8Bytes(value: string): number {
  return encoder.encode(value).length;
}

export function truncateUtf8(value: string, maxBytes: number): string {
  if (value.length * 3 <= maxBytes) return value;
  const { read } = encoder.encodeInto(value, new Uint8Array(maxBytes));
  return read === value.length ? value : value.slice(0, read);
}

export interface FixedFields {
  type: string;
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
  insertId?: string;
  truncated: boolean;
}

const LIMITS = {
  service: FIXED_ID_BYTES,
  level: FIXED_ID_BYTES,
  fingerprint: FIXED_ID_BYTES,
  issueId: FIXED_ID_BYTES,
  traceId: FIXED_ID_BYTES,
  spanId: FIXED_ID_BYTES,
  parentSpanId: FIXED_ID_BYTES,
  requestId: FIXED_ID_BYTES,
  method: FIXED_ID_BYTES,
  metricName: FIXED_ID_BYTES,
  insertId: FIXED_ID_BYTES,
  message: FIXED_TEXT_BYTES,
  error: FIXED_TEXT_BYTES,
  messageTemplate: FIXED_TEMPLATE_BYTES,
  errorTemplate: FIXED_TEMPLATE_BYTES,
  spanName: FIXED_NAME_BYTES,
  transactionName: FIXED_NAME_BYTES,
  url: FIXED_NAME_BYTES,
  path: FIXED_NAME_BYTES,
} as const satisfies Partial<Record<keyof FixedFields, number>>;

// The most bytes that the bounded fixed fields can take, type included.
export const FIXED_FIELDS_MAX_BYTES = FIXED_ID_BYTES + Object.values(LIMITS).reduce((sum, limit) => sum + limit, 0);

function sourceValues(entry: Entry): Record<keyof typeof LIMITS, unknown> {
  return {
    service: entry._service,
    level: entry._logLevel,
    fingerprint: entry._fingerprint,
    issueId: entry._issueId,
    traceId: entry._traceId,
    spanId: entry._spanId,
    parentSpanId: entry._parentSpanId,
    requestId: entry._requestId,
    method: entry._method,
    metricName: entry._metricName,
    insertId: entry._insertId,
    message: entry._message,
    error: entry._error,
    messageTemplate: entry._messageTemplate,
    errorTemplate: entry._errorTemplate,
    spanName: entry._spanName,
    transactionName: entry._transactionName,
    url: entry._url,
    path: entry._path,
  };
}

// Both stores read these values, so a filter on a fixed field matches the same events in each.
export function boundFixedFields(entry: Entry): FixedFields {
  let truncated = false;
  const bound = (value: unknown, maxBytes: number): string | undefined => {
    if (value === undefined || value === null || value === "") return undefined;
    const text = String(value);
    const kept = truncateUtf8(text, maxBytes);
    if (kept.length !== text.length) truncated = true;
    return kept || undefined;
  };
  const fields: FixedFields = { type: bound(entry._type, FIXED_ID_BYTES) ?? "event", truncated: false };
  const values = sourceValues(entry);
  for (const name of Object.keys(LIMITS) as Array<keyof typeof LIMITS>) {
    fields[name] = bound(values[name], LIMITS[name]);
  }
  fields.truncated = truncated;
  return fields;
}
