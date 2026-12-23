import { expect, test } from "bun:test";
import type { Entry } from "@loglane/telemetry/models";
import { FAST_PATH_ABSENT, FAST_PATH_BLOBS, FAST_PATH_DOUBLES, toDataPoint } from "./fast-path";
import { utf8Bytes } from "./fixed-fields";
import { entryToLakeRow, MAX_EVENT_BYTES, type TelemetryLakeRow } from "./lake";

const WS = "ws_00000000000000000000000000000001";

const at = Date.UTC(2026, 11, 2, 12, 0, 0);

function entry(fields: Partial<Entry>): Entry {
  return { _timestamp: at, _type: "span", _source: {}, ...fields } as Entry;
}

test("an entry keeps its fixed fields and splits its attributes by type", () => {
  const row = entryToLakeRow({
    workspaceId: WS,
    dataset: "checkout",
    entry: entry({
      _service: "cart",
      _traceId: "trace",
      _spanName: "GET /cart",
      _durationMs: 12.5,
      _statusCode: 200,
      _source: { "http.route": "/cart", "http.status_code": 200, "cache.hit": true },
    }),
  });

  expect(row).toMatchObject({
    dataset: "checkout",
    type: "span",
    timestamp: "2026-12-02T12:00:00.000Z",
    service: "cart",
    traceId: "trace",
    spanName: "GET /cart",
    durationMs: 12.5,
    statusCode: 200,
    sampleInterval: 1,
    truncated: false,
  });
  expect(row.attrNames).toEqual(["http.route", "cache.hit"]);
  expect(row.attrValues).toEqual(["/cart", "true"]);
  expect(row.numAttrNames).toEqual(["http.status_code"]);
  expect(row.numAttrValues).toEqual([200]);
});

function rowBytes(row: TelemetryLakeRow): number {
  let total = 0;
  for (const value of Object.values(row)) {
    if (typeof value === "string") total += utf8Bytes(value);
    else if (typeof value === "number") total += 8;
    else if (Array.isArray(value)) for (const item of value) total += typeof item === "string" ? utf8Bytes(item) : 8;
  }
  return total;
}

test("an event over 16 KB keeps its first attributes and is marked as truncated", () => {
  const source = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`attribute.${i}`, "x".repeat(3000)]));
  const row = entryToLakeRow({ workspaceId: WS, dataset: "otel", entry: entry({ _source: source }) });

  expect(row.truncated).toBe(true);
  expect(rowBytes(row)).toBeLessThanOrEqual(MAX_EVENT_BYTES);
  expect(row.attrNames[0]).toBe("attribute.0");
  expect(row.attrValues.every((value) => value.length === 2048)).toBe(true);
});

test("the budget counts UTF-8 bytes and every fixed field", () => {
  const wide = "\u00e9\u6f22".repeat(2000);
  const source = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`attribute.${i}`, wide]));
  const row = entryToLakeRow({
    workspaceId: WS,
    dataset: "otel",
    entry: entry({ _source: source, _message: wide, _error: wide, _service: wide, _traceId: wide, _metricName: wide, _method: wide }),
  });

  expect(row.truncated).toBe(true);
  expect(rowBytes(row)).toBeLessThanOrEqual(MAX_EVENT_BYTES);
  expect(utf8Bytes(row.service ?? "")).toBeLessThanOrEqual(256);
  expect(row.message).toBeDefined();
  expect(row.error).toBeDefined();
});

test("the bounded fixed fields always fit, even with an unbounded type", () => {
  const wide = "\u{1F600}".repeat(5000);
  const row = entryToLakeRow({
    workspaceId: WS,
    dataset: "d".repeat(64),
    entry: entry({
      _type: "t".repeat(20000),
      _service: wide,
      _logLevel: wide,
      _fingerprint: wide,
      _traceId: wide,
      _spanId: wide,
      _parentSpanId: wide,
      _requestId: wide,
      _method: wide,
      _metricName: wide,
      _insertId: wide,
      _message: wide,
      _error: wide,
      _messageTemplate: wide,
      _errorTemplate: wide,
      _spanName: wide,
      _transactionName: wide,
      _url: wide,
      _path: wide,
      _statusCode: 503,
      _durationMs: 1,
      _traceDurationMs: 2,
      _startTimeMs: at,
      _endTimeMs: at,
      _source: { note: wide },
    }),
  });

  expect(row.truncated).toBe(true);
  expect(rowBytes(row)).toBeLessThanOrEqual(MAX_EVENT_BYTES);
  expect(row.type).toBe("t".repeat(256));
  expect(row.message).toBeDefined();
  expect(row.path).toBeDefined();
  expect(row.message?.endsWith("\u{1F600}")).toBe(true);
});

test("the lake row and the Analytics Engine point hold the same fixed values", () => {
  const long = entry({ _service: "s".repeat(300), _traceId: "t".repeat(300), _logLevel: "l".repeat(300), _message: "m".repeat(5000), _error: "e".repeat(5000) });
  const row = entryToLakeRow({ workspaceId: WS, dataset: "otel", entry: long });
  const point = toDataPoint({ workspaceId: WS, dataset: "otel", row }, 1);
  const blob = (name: (typeof FAST_PATH_BLOBS)[number]) => point.blobs?.[FAST_PATH_BLOBS.indexOf(name)];

  for (const name of ["type", "service", "level", "traceId"] as const) {
    expect(blob(name)).toBe(row[name] ?? "");
  }
  expect(blob("message")).toBe(row.message ?? "");
  expect(blob("error")).toBe(row.error ?? "");
  expect(row.service).toBe("s".repeat(256));
});

test("a status code of 0 is absent in both stores", () => {
  const zero = entry({ _statusCode: 0 });
  const point = toDataPoint({ workspaceId: WS, dataset: "otel", row: entryToLakeRow({ workspaceId: WS, dataset: "otel", entry: zero }) }, 1);
  expect(entryToLakeRow({ workspaceId: WS, dataset: "otel", entry: zero }).statusCode).toBeUndefined();
  expect(point.doubles?.[FAST_PATH_DOUBLES.indexOf("statusCode")]).toBe(FAST_PATH_ABSENT);
});

test("an event inside the budget is not marked as truncated", () => {
  const row = entryToLakeRow({ workspaceId: WS, dataset: "otel", entry: entry({ _message: "\u6f22".repeat(1000), _source: { "user.name": "\u00e9".repeat(100) } }) });
  expect(row.truncated).toBe(false);
  expect(row.message).toBe("\u6f22".repeat(1000));
});

test("credential values are redacted in source attributes and in nested extra fields", () => {
  const row = entryToLakeRow({
    workspaceId: WS,
    dataset: "otel",
    entry: entry({ _source: { "db.password": "hunter2", "user.id": "u-1" }, "rum.data": { authorization: "Bearer abc", page: "/home" } }),
  });

  expect(JSON.stringify(row)).not.toContain("hunter2");
  expect(JSON.stringify(row)).not.toContain("Bearer abc");
  expect(row.attrNames).toEqual(expect.arrayContaining(["db.password", "user.id", "rum.data.authorization", "rum.data.page"]));
});

test("a zero duration is kept and an absent one stays empty", () => {
  expect(entryToLakeRow({ workspaceId: WS, dataset: "d", entry: entry({ _durationMs: 0 }) }).durationMs).toBe(0);
  expect(entryToLakeRow({ workspaceId: WS, dataset: "d", entry: entry({ _durationMs: 0.5 }) }).durationMs).toBe(0.5);
  expect(entryToLakeRow({ workspaceId: WS, dataset: "d", entry: entry({}) }).durationMs).toBeUndefined();
});

test("a text event keeps its body as the source", () => {
  const row = entryToLakeRow({ workspaceId: WS, dataset: "http", entry: entry({ _type: "event", _source: "plain text line", _message: "plain text line" }) });
  expect(row.source).toBe("plain text line");
  expect(row.attrNames).toEqual([]);
});

test("ingest writes the span keys, the release and whether it failed as columns", () => {
  const span = entryToLakeRow({
    workspaceId: WS,
    dataset: "traces",
    entry: entry({
      _type: "span",
      _spanId: "s2",
      _parentSpanId: "s1",
      _service: "checkout",
      _logLevel: "error",
      _source: {
        "db.system.name": "postgresql",
        "db.namespace": "orders",
        "deployment.environment.name": "production",
        environment: "ignored, the OpenTelemetry key wins",
        "service.version": "2.14.0",
      },
    }),
  });
  expect(span).toMatchObject({ kind: "client", targetType: "database", target: "orders", system: "postgresql", environment: "production", version: "2.14.0", isError: true });

  const log = entryToLakeRow({ workspaceId: WS, dataset: "logs", entry: entry({ _type: "log", _message: "ok", _source: { env: "staging", release: "abc123" } }) });
  expect(log).toMatchObject({ environment: "staging", version: "abc123", isError: false });
  expect(log.attrNames).toContain("env");
});
