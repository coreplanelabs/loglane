import type { opentelemetry } from "@loglane/otel";
import type { EnvelopeItem, Json } from "./envelope";
import { exceptionsOf, exceptionTitle, stacktraceOf } from "./stack";

// Turns what a Sentry SDK sends into OpenTelemetry log records and spans, so that issues, traces, dataset rules and
// scrubbing work on them as they do on everything else:
//   event        a log record, with exception.* attributes when it is an error
//   log          a log record
//   transaction  a span for the transaction, and one for each span in it (SDKs before their span streaming)
//   span         a span

type KeyValue = opentelemetry.proto.common.v1.IKeyValue;
type AnyValue = opentelemetry.proto.common.v1.IAnyValue;
type ResourceLogs = opentelemetry.proto.logs.v1.IResourceLogs;
type ResourceSpans = opentelemetry.proto.trace.v1.IResourceSpans;
type LogRecord = opentelemetry.proto.logs.v1.ILogRecord;
type Span = opentelemetry.proto.trace.v1.ISpan;

export interface Converted {
  resourceLogs: ResourceLogs[];
  resourceSpans: ResourceSpans[];
}

// A record over 64 KB is refused whole, so a long value is cut and the attributes stop before that.
const MAX_VALUE_CHARS = 4_000;
const MAX_STACK_CHARS = 16_000;
const MAX_ATTRIBUTES_CHARS = 40_000;
const MAX_DEPTH = 3;
const MAX_BREADCRUMBS = 30;

const object = (value: unknown): Json => (value && typeof value === "object" && !Array.isArray(value) ? (value as Json) : {});
const objects = (value: unknown): Json[] => (Array.isArray(value) ? value.filter((item): item is Json => Boolean(item) && typeof item === "object") : []);
const text = (value: unknown): string | undefined => (typeof value === "string" && value ? value : undefined);

class Attributes {
  readonly all: KeyValue[] = [];
  private room = MAX_ATTRIBUTES_CHARS;

  set(key: string, value: unknown, max = MAX_VALUE_CHARS): this {
    const any = anyValue(value, max);
    if (!any) return this;
    const size = key.length + (any.stringValue?.length ?? 8);
    if (size > this.room) return this;
    this.room -= size;
    this.all.push({ key, value: any });
    return this;
  }

  /** Each field of an object as `<prefix>.<field>`. */
  under(prefix: string, values: unknown, depth = MAX_DEPTH): this {
    for (const [key, value] of Object.entries(object(values))) {
      if (depth > 1 && value && typeof value === "object" && !Array.isArray(value)) this.under(`${prefix}.${key}`, value, depth - 1);
      else this.set(`${prefix}.${key}`, value);
    }
    return this;
  }
}

function anyValue(value: unknown, max: number): AnyValue | undefined {
  if (value === null || value === undefined || value === "") return undefined;
  if (typeof value === "string") return { stringValue: value.slice(0, max) };
  if (typeof value === "boolean") return { boolValue: value };
  if (typeof value === "number") return Number.isSafeInteger(value) ? { intValue: value } : { doubleValue: value };
  return { stringValue: (JSON.stringify(value) ?? "").slice(0, max) };
}

// The last whole second whose nanoseconds fit OTLP's uint64, in the year 2554.
const MAX_SECONDS = 18_446_744_073;

// Seconds since the epoch, or a date. Older SDKs leave the offset out of a date that is in UTC.
export function unixNano(value: unknown): string | undefined {
  const seconds = typeof value === "number" ? value : typeof value === "string" && /^\d+(\.\d+)?$/.test(value) ? Number(value) : undefined;
  if (seconds !== undefined) return seconds > 0 && seconds <= MAX_SECONDS ? `${Math.round(seconds * 1_000_000)}000` : undefined;
  if (typeof value !== "string") return undefined;
  const ms = Date.parse(/(z|[+-]\d{2}:?\d{2})$/i.test(value) ? value : `${value}Z`);
  return ms > 0 && ms <= MAX_SECONDS * 1000 ? `${ms}000000` : undefined;
}

const LEVELS: Record<string, { severityText: string; severityNumber: number }> = {
  trace: { severityText: "trace", severityNumber: 1 },
  debug: { severityText: "debug", severityNumber: 5 },
  log: { severityText: "info", severityNumber: 9 },
  info: { severityText: "info", severityNumber: 9 },
  warn: { severityText: "warn", severityNumber: 13 },
  warning: { severityText: "warn", severityNumber: 13 },
  error: { severityText: "error", severityNumber: 17 },
  fatal: { severityText: "fatal", severityNumber: 21 },
};
const severity = (level: unknown, fallback: string) => LEVELS[text(level)?.toLowerCase() ?? fallback] ?? LEVELS[fallback];

// Tags come as an object, or as a list of pairs.
function tagsOf(value: unknown): Json {
  if (Array.isArray(value)) return Object.fromEntries(value.filter((pair): pair is [string, unknown] => Array.isArray(pair) && typeof pair[0] === "string"));
  return object(value);
}

function resource(service: string | undefined, environment: unknown, release: unknown): { attributes: KeyValue[] } {
  return { attributes: new Attributes().set("service.name", service).set("deployment.environment.name", environment).set("service.version", release).all };
}

function eventResource(event: Json, service: string | undefined) {
  const tags = tagsOf(event.tags);
  return resource(text(tags["service.name"]) ?? text(tags.service) ?? service, event.environment, event.release);
}

// What a person did before the error, one line each. The data of a breadcrumb is left out but for a request's.
function breadcrumbs(value: unknown): string | undefined {
  const crumbs = Array.isArray(value) ? objects(value) : objects(object(value).values);
  const lines = crumbs.slice(-MAX_BREADCRUMBS).map((crumb) => {
    const data = object(crumb.data);
    const nano = unixNano(crumb.timestamp);
    const time = nano ? new Date(Number(BigInt(nano) / 1_000_000n)).toISOString() : undefined;
    return [time, text(crumb.level), text(crumb.category), text(crumb.message), text(data.method), text(data.url), data.status_code]
      .filter((part) => part !== undefined && part !== null)
      .join(" ");
  });
  return lines.join("\n") || undefined;
}

// What events and transactions share.
function describe(attributes: Attributes, event: Json): Attributes {
  const request = object(event.request);
  const headers = Object.entries(object(request.headers)).find(([name]) => name.toLowerCase() === "user-agent");
  const user = object(event.user);
  const { trace: _trace, ...contexts } = object(event.contexts);
  return (
    attributes
      .set("sentry.event_id", event.event_id)
      .set("sentry.transaction", event.transaction)
      .set("http.request.method", request.method)
      .set("url.full", request.url)
      .set("user_agent.original", headers?.[1])
      .set("user.id", user.id)
      .set("user.email", user.email)
      .set("user.name", user.username ?? user.name)
      // "{{auto}}" asks Sentry to fill in the address the event came from.
      .set("user.ip_address", user.ip_address === "{{auto}}" ? undefined : user.ip_address)
      .under("tags", tagsOf(event.tags))
      .under("extra", event.extra)
      .under("contexts", contexts)
      .set("server.address", event.server_name)
      .set("sentry.dist", event.dist)
      .set("sentry.platform", event.platform)
      .set("telemetry.sdk.name", object(event.sdk).name)
      .set("telemetry.sdk.version", object(event.sdk).version)
  );
}

function messageOf(event: Json): string | undefined {
  const entry = object(event.logentry);
  const message = object(event.message);
  return text(event.message) ?? text(message.formatted) ?? text(message.message) ?? text(entry.formatted) ?? text(entry.message);
}

function eventRecord(event: Json): LogRecord {
  const attributes = new Attributes();
  const caught = exceptionsOf(event).at(-1);
  // captureMessage with a stack trace has an exception too, with no type.
  const exception = caught && text(caught.type) ? caught : undefined;
  const stack = stacktraceOf(event);
  if (exception) {
    const mechanism = object(exception.mechanism);
    attributes
      .set("exception.type", exception.type)
      .set("exception.message", text(exception.value) ?? exception.type)
      .set("exception.stacktrace", stack, MAX_STACK_CHARS)
      .set("exception.handled", mechanism.handled)
      .set("exception.mechanism", mechanism.type);
  } else attributes.set("stacktrace", stack, MAX_STACK_CHARS);
  describe(attributes, event)
    .set("sentry.logger", event.logger)
    .set("sentry.fingerprint", event.fingerprint)
    .set("sentry.breadcrumbs", breadcrumbs(event.breadcrumbs), MAX_STACK_CHARS);
  const trace = object(object(event.contexts).trace);
  return {
    timeUnixNano: unixNano(event.timestamp) as never,
    ...severity(event.level, "error"),
    body: { stringValue: (messageOf(event) ?? (caught && exceptionTitle(caught)) ?? "Event without a message").slice(0, MAX_VALUE_CHARS) },
    traceId: trace.trace_id as never,
    spanId: trace.span_id as never,
    attributes: attributes.all,
  };
}

// Logs and streamed spans carry their attributes as { value, type }. The SDK's own list of integrations is noise.
const SKIPPED_ATTRIBUTES: ReadonlySet<string> = new Set(["sentry.release", "sentry.environment", "sentry.sdk.integrations", "sentry.sdk.packages"]);

function typedAttributes(item: Json): Json {
  return Object.fromEntries(
    Object.entries(object(item.attributes)).map(([key, attribute]) => [
      key,
      attribute && typeof attribute === "object" && "value" in attribute ? (attribute as Json).value : attribute,
    ]),
  );
}

function typedResource(values: Json, service: string | undefined) {
  return resource(text(values["service.name"]) ?? service, values["sentry.environment"], values["sentry.release"]);
}

function setTyped(attributes: Attributes, values: Json): Attributes {
  for (const [key, value] of Object.entries(values)) if (key !== "service.name" && !SKIPPED_ATTRIBUTES.has(key)) attributes.set(key, value);
  return attributes;
}

function logRecord(item: Json, values: Json): LogRecord {
  return {
    timeUnixNano: unixNano(item.timestamp) as never,
    ...severity(item.level, "info"),
    body: { stringValue: (text(item.body) ?? "").slice(0, MAX_VALUE_CHARS) },
    traceId: item.trace_id as never,
    spanId: (item.span_id ?? values["sentry.trace.parent_span_id"]) as never,
    attributes: setTyped(new Attributes(), values).all,
  };
}

// Sentry names what a span does (its op), where OpenTelemetry has a kind.
function spanKind(op: string): number {
  if (/^(http\.server|websocket\.server|rpc\.server|function|graphql\.server)\b/.test(op)) return 2;
  if (/^(http\.client|http$|db|cache|rpc|grpc\.client|gen_ai)\b/.test(op)) return 3;
  if (/^queue\.(publish|submit|create)\b/.test(op)) return 4;
  if (/^queue\.(process|receive|task)\b/.test(op)) return 5;
  return 1;
}

// The caller's own mistakes, like OpenTelemetry's 4xx on a server span, are not failures of the span.
const NOT_FAILURES: ReadonlySet<string> = new Set([
  "cancelled",
  "invalid_argument",
  "not_found",
  "already_exists",
  "permission_denied",
  "unauthenticated",
  "resource_exhausted",
  "failed_precondition",
  "out_of_range",
]);

function spanStatus(status: unknown): Span["status"] {
  const name = text(status);
  if (!name || NOT_FAILURES.has(name)) return undefined;
  if (name === "ok") return { code: 1 };
  return { code: 2, message: name === "error" ? undefined : name };
}

// Null for a span without the ids or the times a trace is drawn from.
function span(
  fields: { name?: string; op: string; traceId: unknown; spanId: unknown; parentId: unknown; start: unknown; end: unknown; status: unknown },
  attributes: Attributes,
): Span | null {
  const start = unixNano(fields.start);
  const end = unixNano(fields.end);
  if (!text(fields.traceId) || !text(fields.spanId) || !start || !end) return null;
  return {
    traceId: fields.traceId as never,
    spanId: fields.spanId as never,
    parentSpanId: (text(fields.parentId) ?? undefined) as never,
    name: (fields.name ?? (fields.op || "span")).slice(0, MAX_VALUE_CHARS),
    kind: spanKind(fields.op),
    startTimeUnixNano: start as never,
    endTimeUnixNano: end as never,
    status: spanStatus(fields.status),
    attributes: attributes.all,
  };
}

function transactionSpans(event: Json): Array<Span | null> {
  const trace = object(object(event.contexts).trace);
  const op = text(trace.op) ?? "";
  const root = new Attributes().set("sentry.op", op);
  setTyped(root, object(trace.data));
  describe(root, event);
  return [
    span(
      {
        name: text(event.transaction),
        op,
        traceId: trace.trace_id,
        spanId: trace.span_id,
        parentId: trace.parent_span_id,
        start: event.start_timestamp,
        end: event.timestamp,
        status: trace.status,
      },
      root,
    ),
    ...objects(event.spans).map((child) => {
      const childOp = text(child.op) ?? "";
      const attributes = setTyped(new Attributes().set("sentry.op", childOp), object(child.data)).under("tags", tagsOf(child.tags));
      return span(
        {
          name: text(child.description),
          op: childOp,
          traceId: child.trace_id ?? trace.trace_id,
          spanId: child.span_id,
          parentId: child.parent_span_id,
          start: child.start_timestamp,
          end: child.timestamp,
          status: child.status,
        },
        attributes,
      );
    }),
  ];
}

function streamedSpan(item: Json, values: Json): Span | null {
  return span(
    {
      name: text(item.name),
      op: text(values["sentry.op"]) ?? "",
      traceId: item.trace_id,
      spanId: item.span_id,
      parentId: item.parent_span_id,
      start: item.start_timestamp,
      end: item.end_timestamp,
      status: item.status,
    },
    setTyped(new Attributes(), values),
  );
}

// `service` is the one the DSN names. A `service` tag, or a service.name attribute, on the event itself wins over it.
export function convertItems(items: EnvelopeItem[], service: string | undefined, rejected: { count: number }): Converted {
  const converted: Converted = { resourceLogs: [], resourceSpans: [] };
  const addSpans = (from: ReturnType<typeof resource>, spans: Array<Span | null>) => {
    const complete = spans.filter((item): item is Span => item !== null);
    rejected.count += spans.length - complete.length;
    if (complete.length) converted.resourceSpans.push({ resource: from, scopeSpans: [{ spans: complete }] });
  };
  for (const { type, payload } of items) {
    if (type === "event") converted.resourceLogs.push({ resource: eventResource(payload, service), scopeLogs: [{ logRecords: [eventRecord(payload)] }] });
    else if (type === "transaction") addSpans(eventResource(payload, service), transactionSpans(payload));
    else {
      for (const item of objects(payload.items)) {
        const values = typedAttributes(item);
        const from = typedResource(values, service);
        if (type === "log") converted.resourceLogs.push({ resource: from, scopeLogs: [{ logRecords: [logRecord(item, values)] }] });
        else addSpans(from, [streamedSpan(item, values)]);
      }
    }
  }
  return converted;
}
