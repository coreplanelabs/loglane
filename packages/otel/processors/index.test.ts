import { describe, expect, mock, test } from "bun:test";

mock.module("@loglane/core/logger", () => ({ error: mock(), info: mock(), warn: mock() }));
const { getEventsFromPayload } = await import("./index");

const dataset = { slug: "otel" };
const startNs = "1764700000000000000";
const endNs = "1764700000250000000";
const kv = (key: string, stringValue: string) => ({ key, value: { stringValue } });
const resource = { attributes: [kv("service.name", "checkout")] };
const json = (payload: unknown) => new TextEncoder().encode(JSON.stringify(payload));

describe("OTLP/JSON traces", () => {
  test("a span becomes one entry with its ids, timing and service", async () => {
    const payload = {
      resourceSpans: [
        {
          resource,
          scopeSpans: [
            {
              spans: [
                {
                  traceId: "5b8efff798038103d269b633813fc60c",
                  spanId: "eee19b7ec3c1b174",
                  name: "GET /cart",
                  startTimeUnixNano: startNs,
                  endTimeUnixNano: endNs,
                  attributes: [kv("http.method", "GET"), kv("authorization", "Bearer secret-value")],
                },
              ],
            },
          ],
        },
      ],
    };
    const [span] = await getEventsFromPayload(dataset, "application/json", json(payload), "traces");
    expect(span).toMatchObject({
      _dataset: "otel",
      _type: "span",
      _traceId: "5b8efff798038103d269b633813fc60c",
      _spanId: "eee19b7ec3c1b174",
      _spanName: "GET /cart",
      _service: "checkout",
      _startTimeMs: 1764700000000,
      _durationMs: 250,
      _traceDurationMs: 250,
    });
    expect(JSON.stringify(span?._source)).not.toContain("secret-value");
  });
});

function tracePayload(span: Record<string, unknown>) {
  return {
    resourceSpans: [
      {
        resource,
        scopeSpans: [
          { spans: [{ traceId: "5b8efff798038103d269b633813fc60c", spanId: "eee19b7ec3c1b174", name: "GET /cart", startTimeUnixNano: startNs, endTimeUnixNano: endNs, ...span }] },
        ],
      },
    ],
  };
}

async function firstSpan(span: Record<string, unknown>) {
  const [entry] = await getEventsFromPayload(dataset, "application/json", json(tracePayload(span)), "traces");
  return entry;
}

describe("OTLP span status", () => {
  test("a span with an error status and no exception event is an error", async () => {
    const span = await firstSpan({ status: { code: 2, message: "request refused" } });
    expect(span).toMatchObject({ _logLevel: "error", _error: "request refused" });
    expect(span?._message).not.toEndWith("Ok");
    expect(span?._source).toMatchObject({ "status.code": "error", "status.message": "request refused" });
  });

  test("an error status without a message still marks the span as an error", async () => {
    expect(await firstSpan({ status: { code: "STATUS_CODE_ERROR" } })).toMatchObject({ _logLevel: "error", _error: "Span status error" });
  });

  test("a server span that answers 5xx is an error and keeps its status code", async () => {
    const span = await firstSpan({ kind: 2, attributes: [{ key: "http.response.status_code", value: { intValue: 503 } }] });
    expect(span).toMatchObject({ _logLevel: "error", _error: "HTTP 503", _statusCode: 503 });
  });

  test("a client span that receives 5xx is an error", async () => {
    const span = await firstSpan({ kind: 3, attributes: [{ key: "http.response.status_code", value: { intValue: 503 } }] });
    expect(span).toMatchObject({ _logLevel: "error", _error: "HTTP 503", _statusCode: 503 });
  });

  test("a client span that receives 4xx is an error, and a server span that answers 4xx is not", async () => {
    const status = [{ key: "http.response.status_code", value: { intValue: 404 } }];
    expect(await firstSpan({ kind: 3, attributes: status })).toMatchObject({ _logLevel: "error", _error: "HTTP 404" });
    expect(await firstSpan({ kind: 2, attributes: status })).toMatchObject({ _logLevel: "info", _error: undefined });
  });

  test("an ok span stays info", async () => {
    expect(await firstSpan({ status: { code: 1 } })).toMatchObject({ _logLevel: "info", _error: undefined });
  });
});

describe("OTLP span durations", () => {
  test("a sub-millisecond span keeps its fractional duration", async () => {
    const span = await firstSpan({ endTimeUnixNano: "1764700000000500000" });
    expect(span?._durationMs).toBe(0.5);
  });

  test("a zero-duration span keeps a duration of zero", async () => {
    const span = await firstSpan({ endTimeUnixNano: startNs });
    expect(span?._durationMs).toBe(0);
    expect(span?._traceDurationMs).toBe(0);
  });
});

describe("OTLP/JSON logs", () => {
  test("a log record keeps its message, level and trace correlation", async () => {
    const payload = {
      resourceLogs: [
        {
          resource,
          scopeLogs: [
            {
              logRecords: [
                {
                  timeUnixNano: startNs,
                  severityText: "ERROR",
                  body: { stringValue: "payment declined" },
                  traceId: "5b8efff798038103d269b633813fc60c",
                  attributes: [kv("password", "hunter2")],
                },
              ],
            },
          ],
        },
      ],
    };
    const [log] = await getEventsFromPayload(dataset, "application/json", json(payload), "logs");
    expect(log).toMatchObject({
      _type: "log",
      _message: "payment declined",
      _logLevel: "error",
      _error: "payment declined",
      _service: "checkout",
      _traceId: "5b8efff798038103d269b633813fc60c",
      _timestamp: 1764700000000,
    });
    expect(JSON.stringify(log?._source)).not.toContain("hunter2");
  });

  test("an error log without a body is still an error", async () => {
    const record = (attributes: ReturnType<typeof kv>[]) => ({
      resourceLogs: [
        {
          resource,
          scopeLogs: [{ logRecords: [{ timeUnixNano: startNs, severityNumber: 17, traceId: "5b8efff798038103d269b633813fc60c", attributes }] }],
        },
      ],
    });
    const [typed] = await getEventsFromPayload(dataset, "application/json", json(record([kv("exception.type", "TimeoutError")])), "logs");
    expect(typed).toMatchObject({ _logLevel: "error", _error: "TimeoutError", _message: undefined });
    const [bare] = await getEventsFromPayload(dataset, "application/json", json(record([kv("component", "worker")])), "logs");
    expect(bare).toMatchObject({ _logLevel: "error", _error: "error log" });
  });
});

describe("OTLP/JSON metrics", () => {
  test("each gauge data point becomes an entry named after its metric", async () => {
    const payload = {
      resourceMetrics: [
        {
          resource,
          scopeMetrics: [
            {
              metrics: [
                {
                  name: "queue.depth",
                  unit: "1",
                  gauge: {
                    dataPoints: [
                      { timeUnixNano: startNs, asInt: "42" },
                      { timeUnixNano: endNs, asInt: "40" },
                    ],
                  },
                },
              ],
            },
          ],
        },
      ],
    };
    const entries = await getEventsFromPayload(dataset, "application/json", json(payload), "metrics");
    expect(entries).toHaveLength(2);
    expect(entries[0]).toMatchObject({ _metricName: "queue.depth", _service: "checkout", _dataset: "otel" });
  });
});

test("an empty export produces no entries", async () => {
  expect(await getEventsFromPayload(dataset, "application/json", json({}), "traces")).toEqual([]);
});

test("span kind is stored as a `kind` attribute", async () => {
  const { spanKindName } = await import("./traces");
  expect(spanKindName({ kind: 2 } as never)).toBe("server");
  expect(spanKindName({ kind: "SPAN_KIND_CLIENT" } as never)).toBe("client");
  expect(spanKindName({ kind: 0 } as never)).toBeUndefined();
});

describe("attributes", () => {
  const attributes = [
    { key: "args", value: { arrayValue: { values: [{ stringValue: "a" }, { intValue: "2" }] } } },
    { key: "cart", value: { kvlistValue: { values: [{ key: "items", value: { intValue: "3" } }] } } },
    { key: "digest", value: { bytesValue: "AQID" } },
    { key: "empty", value: { stringValue: "" } },
    { key: "ok", value: { boolValue: false } },
  ];

  test("lists, maps, bytes and empty text are kept, flattened like the rest of the event", async () => {
    const [span] = await getEventsFromPayload(dataset, "application/json", json(tracePayload({ attributes })), "traces");
    expect(span?._source).toMatchObject({ "args.0": "a", "args.1": 2, "cart.items": 3, digest: "AQID", empty: "", ok: false });
  });

  test("bytes from protobuf are base64 once", async () => {
    const { opentelemetry } = await import("../generated/compiled");
    const TracesData = opentelemetry.proto.trace.v1.TracesData;
    const span = { name: "GET /cart", startTimeUnixNano: 1, endTimeUnixNano: 2, attributes: [{ key: "digest", value: { bytesValue: new Uint8Array([1, 2, 3]) } }] };
    const body = TracesData.encode(TracesData.create({ resourceSpans: [{ scopeSpans: [{ spans: [span] }] }] } as never)).finish();
    const [entry] = await getEventsFromPayload(dataset, "application/x-protobuf", body, "traces");
    expect(entry?._source).toMatchObject({ digest: "AQID" });
  });

  test("a span's own attribute wins over the resource's of the same name", async () => {
    const [span] = await getEventsFromPayload(dataset, "application/json", json(tracePayload({ attributes: [kv("service.name", "payments")] })), "traces");
    expect(span?._service).toBe("payments");
  });
});

describe("what is left out is counted", () => {
  test("a metric with many series is kept point by point; only a point that is too large is rejected", async () => {
    const dataPoints = Array.from({ length: 500 }, (_, i) => ({ asDouble: i, timeUnixNano: startNs, attributes: [kv("series", `${i}-${"x".repeat(200)}`)] }));
    dataPoints.push({ asDouble: 1, timeUnixNano: startNs, attributes: [kv("series", "x".repeat(70_000))] });
    const payload = { resourceMetrics: [{ resource, scopeMetrics: [{ metrics: [{ name: "queue.depth", gauge: { dataPoints } }] }] }] };
    const rejected = { count: 0 };
    expect(await getEventsFromPayload(dataset, "application/json", json(payload), "metrics", rejected)).toHaveLength(500);
    expect(rejected.count).toBe(1);
  });

  test("a span that is too large is rejected", async () => {
    const rejected = { count: 0 };
    expect(await getEventsFromPayload(dataset, "application/json", json(tracePayload({ attributes: [kv("blob", "x".repeat(70_000))] })), "traces", rejected)).toEqual([]);
    expect(rejected.count).toBe(1);
  });
});
