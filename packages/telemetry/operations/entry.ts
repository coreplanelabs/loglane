import dayjs from "dayjs";
import utc from "dayjs/plugin/utc";
dayjs.extend(utc);

export const errorLevels = ["error", "err", "fatal", "critical"];
export const possibleErrorKeys = [
  "error.name",
  "error.message",
  "error.code",
  "error",
  "@message.data.errorMessage",
  "@message.error",
  "data.errorMessage",
  "e.name",
  "e.message",
  "e.code",
  "e",
  "err.name",
  "err.message",
  "err.code",
  "err",
  "fatal",
];
export const possibleLogLevelKeys = [
  "level",
  "Level",
  "lvl",
  "LogLevel",
  "logLevel",
  "log_level",
  "message.level",
  "msg.level",
  "log.level",
  "@message.level",
  "@message.lvl",
  "loglevel",
];
export const possibleMessageKeys = [
  "@message",
  "message",
  "Message",
  "Log",
  "log",
  "msg",
  "@message.message",
  "@message.msg",
  "content",
  "@message.data.message",
  "@message.data.msg",
  "data.message",
  "data.Message",
  "data.msg",
];
export const possibleTimestampKeys = ["timestamp", "@timestamp", "date", "datetime", "ts", "@ts", "time"];
export const possibleTraceIdKeys = [
  "trace_id",
  "traceId",
  "traceID",
  "trace.id",
  "xray_trace_id",
  "@message.traceId",
  "@message.trace_id",
  "@message.traceID",
  "@message.trace.id",
];
export const possibleSpanIdKeys = ["span_id", "spanId", "spanID", "span.id", "@message.spanId", "@message.span_id", "@message.spanID", "@message.span.id"];
export const possibleDurationKeys = ["duration", "durationMS", "durationms", "responseTime", "@duration"];
export const possibleRequestIdKeys = [
  "@requestId",
  "requestid",
  "function_request_id",
  "integrationrequestid",
  "integration_request_id",
  "aws_request_id",
  "request_id",
  "requestId",
  "requestID",
  "request.id",
  "reqId",
  "@message.requestId",
  "@message.request_id",
  "$cloudflare.event.ScheduledTimeMs",
  "$cloudflare.requestId",
  "faas.execution",
  "faas.invocation_id",
];

export const possibleStatusCodeKeys = ["statusCode", "status_code", "http.status_code", "$vercel.proxy.statusCode"];

export function findMessageField(record: Record<string, unknown>) {
  for (const field of possibleMessageKeys) {
    const val = record[field];
    if (typeof val === "string") {
      return { value: val, field };
    }
  }
}

// Epochs arrive in seconds, milliseconds, microseconds or nanoseconds; the size tells which. Returns milliseconds.
export function epochToMs(value: number): number {
  if (value < 1e10) return Math.round(value * 1000);
  if (value < 1e14) return Math.round(value);
  return Math.round(value < 1e17 ? value / 1e3 : value / 1e6);
}

export function findTimestampField(record?: Record<string, unknown>): number | undefined {
  if (!record) return undefined;
  for (const field of possibleTimestampKeys) {
    const val = record[field];
    if (val && typeof val === "number") {
      return epochToMs(val);
    }
    if (val && typeof val === "string") {
      if (/^\d{10,19}(\.\d+)?$/.test(val)) return epochToMs(Number(val));
      const value = dayjs.utc(val).valueOf();
      if (!Number.isNaN(value)) {
        return value;
      }
    }
  }
}

export function findLogLevelField(record?: Record<string, unknown>) {
  if (!record) return undefined;
  for (const field of possibleLogLevelKeys) {
    const val = record[field];
    if (val && typeof val === "string") {
      return val;
    }
  }
}

export function findErrorField(record?: Record<string, unknown>) {
  if (!record) return undefined;
  for (const field of possibleErrorKeys) {
    const val = record[field];
    if (val && typeof val === "string") {
      return val;
    }
  }

  if (record["$vercel.type"] === "stderr") {
    if (typeof record["@type"] === "string" && ["START", "END", "REPORT"].includes(record["@type"])) return "";
    const message = findMessageField(record)?.value;
    // ignore the JS objects that were not stringified by users - vercel will send them one line at the time
    if (message?.endsWith(",") || message?.endsWith("}") || message?.endsWith("{")) return "";
    return message || "error";
  }
}

export interface TracingMetadata {
  _traceDurationMs?: number;
  _durationMs?: number;
  _requestId?: string;
  _traceId?: string;
  _spanId?: string;
  _message?: string;
  _statusCode?: number;
}

// Things users can override in the body of the event
export interface EntryOverrides {
  _entrypoint?: string;
  _service?: string;
}

// Returns metadata for tracing
export function getTracingMetadata(source?: { [a: string]: string | number | boolean }): TracingMetadata {
  if (!source) return {};
  const tracingMetadata: TracingMetadata = {};

  const durationKey = possibleDurationKeys.find((key) => source[key] !== undefined && source[key] !== "" && Number.isFinite(Number(source[key])));
  const duration = durationKey ? Number(source[durationKey]) : undefined;
  tracingMetadata._traceDurationMs = duration;
  tracingMetadata._durationMs = duration;

  const requestIdKey = possibleRequestIdKeys.find((key) => source[key]);
  tracingMetadata._requestId = requestIdKey ? String(source[requestIdKey]) : undefined;

  const traceIdKey = possibleTraceIdKeys.find((key) => source[key]);
  tracingMetadata._traceId = traceIdKey ? String(source[traceIdKey]) : undefined;

  const spanIdKey = possibleSpanIdKeys.find((key) => source[key]);
  tracingMetadata._spanId = spanIdKey ? String(source[spanIdKey]) : undefined;

  const statusCodeKey = possibleStatusCodeKeys.find((key) => source[key] !== undefined);
  if (statusCodeKey) {
    const val = Number(source[statusCodeKey]);
    if (!Number.isNaN(val)) {
      tracingMetadata._statusCode = val;
    }
  }

  tracingMetadata._message = findMessageField(source)?.value;

  return tracingMetadata;
}

export function getOverrides(source?: { [a: string]: string | number | boolean }): EntryOverrides {
  if (!source) return {};
  const overrides: EntryOverrides = {};

  overrides._entrypoint = String(source?._entrypoint || "");
  overrides._service = stringOrUndefined(source.service);

  return overrides;
}

export function filterUndefinedProperties(obj: Record<string, unknown>): Record<string, unknown> {
  return Object.keys(obj).reduce(
    (result, key) => {
      if (obj[key] !== undefined) {
        result[key] = obj[key];
      }
      return result;
    },
    {} as Record<string, unknown>,
  );
}

export function getErrorMetadata(source: { [a: string]: string | number | boolean | undefined }) {
  let _error = findErrorField(source);
  const _logLevel = findLogLevelField(source);

  const isErrorLogLevel = errorLevels.some((level) => level === _logLevel?.toString()?.toLowerCase());
  // If it's an error log level put the message field in the error
  if (isErrorLogLevel) {
    const message = findMessageField(source)?.value;
    const foundError = _error;

    _error = message || foundError;
    // Make an exception for "Invoke Error" from Lambda, pick the real error
    if (message === "Invoke Error") {
      _error = foundError;
    }
  }

  // If the level exists but it's not an error, even if you found an error, ignore it -> this will be for things like console.warn()
  if (_logLevel && !isErrorLogLevel) {
    _error = undefined;
  }

  /**
   * Node.JS Errors
   */
  if (typeof source["@message"] === "string" && source["@message"].startsWith("Uncaught")) {
    _error = source["@message"] as string;
  }

  /**
   * Python Errors
   */
  if (typeof source["@message"] === "string" && source["@message"].startsWith("Exception:")) {
    _error = source["@message"] as string;
  }

  return { _error, _logLevel };
}

export function stringOrUndefined(val?: string | number | boolean) {
  if (val === undefined || val === null) return undefined;
  return String(val);
}

export function toBoolean(str: string): boolean | string {
  if (["true", "True", "TRUE"].includes(str)) return true;
  if (["false", "False", "FALSE"].includes(str)) return false;
  return str;
}

export function toNumber(str: string): number | typeof NaN {
  const test = /^\d+(\.\d+)?$/.test(str);
  if (test) return Number.parseFloat(str);
  return Number.NaN;
}

export function getEntrypoint(logGroup: string, awsService: string, ns: string): string {
  if (awsService === "lambda" || logGroup.includes("/aws/lambda/")) return logGroup.replace("/aws/lambda/", "");
  if (awsService === "apigateway") {
    if (logGroup.includes("/aws/api-gateway/")) {
      return `${logGroup.replace("/aws/api-gateway/", "")}`;
    }
    if (logGroup.includes("/aws/vendedlogs/apis")) {
      return getSSTAPIEntrypoint(logGroup);
    }
    return logGroup;
  }
  if (awsService === "apprunner" || logGroup.includes("/aws/apprunner")) {
    return getAppRunnerEntrypoint(logGroup);
  }
  if (awsService === "ecs" || logGroup.startsWith("ecs")) {
    return ns;
  }
  return logGroup;
}

export function getLogsAwsServiceOrigin(logGroup: string, service: string): string {
  if (service === "lambda" || logGroup.includes("/aws/lambda/")) return "lambda";
  if (service === "apigateway" || logGroup.includes("/aws/api-gateway/")) return "apigateway";
  if (service === "apprunner" || logGroup.includes("/aws/apprunner/")) return "apprunner";
  if (service === "ecs" || logGroup.startsWith("ecs")) return "ecs";
  return "lambda";
}

// The text after the first `before`, up to the next `after`.
function textBetween(s: string, before: string, after: string): string | null {
  const found = s.indexOf(before);
  if (found === -1) return null;
  const start = found + before.length;
  const end = s.indexOf(after, start);
  return end === -1 ? null : s.slice(start, end);
}

function getAppRunnerEntrypoint(logGroup: string): string {
  const extracted = textBetween(logGroup, "/aws/apprunner/", "/application");
  if (extracted) {
    const [service] = extracted.split("/");
    return service || logGroup;
  }
  return logGroup;
}

function getSSTAPIEntrypoint(logGroup: string): string {
  return textBetween(logGroup, "/aws/vendedlogs/apis/", "/default") || logGroup;
}

export function isTimestampValid(timestamp: number | string) {
  const now = dayjs();
  const date = dayjs(timestamp);

  if (!date.isValid()) return false;

  const isInFuture = date.isAfter(now.add(2, "days"));
  const isInDistantPast = date.isBefore(now.subtract(2, "days"));

  if (isInFuture || isInDistantPast) return false;
  return true;
}
