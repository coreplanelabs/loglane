import { describe, expect, test } from "bun:test";
import {
  arrivalFilters,
  arrivalsFrom,
  eventsUrl,
  otlpEndpoint,
  SEND_DATA_LANGUAGES,
  sendDataSnippet,
  sendDataStatus,
  sentryDsn,
  servicesInEvents,
  TOKEN_PLACEHOLDER,
  totalCount,
} from "./send-data";

const endpoints = { events: "https://events.loglane.example", otlp: "https://otel.loglane.example", otlpGrpc: "otel-grpc.loglane.example:443" };
const target = { endpoints, token: "lli_abc", dataset: "checkout-api", service: "checkout" };

describe("send data snippets", () => {
  test("point at the events and OTLP receivers the settings return", () => {
    expect(eventsUrl(target)).toBe("https://events.loglane.example/v1/checkout-api");
    expect(otlpEndpoint(endpoints)).toBe("https://otel.loglane.example");
    expect(eventsUrl({ endpoints: { events: "http://localhost:8788/events/", otlp: "", otlpGrpc: null }, dataset: "d" })).toBe("http://localhost:8788/events/v1/d");
  });

  test("every snippet carries the token, the dataset and the service", () => {
    for (const language of SEND_DATA_LANGUAGES) {
      const snippet = sendDataSnippet(language, target);
      expect(snippet.code).toContain("lli_abc");
      expect(snippet.code).toContain("checkout-api");
      expect(snippet.code).toContain("checkout");
      expect(snippet.instruction.length).toBeGreaterThan(0);
    }
  });

  test("the test command sends five requests, each a linked trace with logs that carry its ids", () => {
    const bash = sendDataSnippet("bash", { ...target, token: TOKEN_PLACEHOLDER }).code;
    expect(bash).toContain(`"https://otel.loglane.example/v1/traces"`);
    expect(bash).toContain(`"https://otel.loglane.example/v1/logs"`);
    expect(bash).toContain(`-H "x-loglane-token: ${TOKEN_PLACEHOLDER}"`);
    expect(bash).toContain(`{"key":"service.name","value":{"stringValue":"checkout"}}`);
    // Five requests make a long paste; a much larger one freezes some terminals for seconds.
    expect(bash.length).toBeLessThan(14_000);

    const now = 1_700_000_000_000;
    const [traces, logs] = bash
      .split("<<EOF\n")
      .slice(1)
      .map((part) =>
        JSON.parse(
          (part.split("\nEOF")[0] ?? "")
            .replace(/\$([TR])(\d)/g, (_, kind: string, index: string) => `${kind}${index}`)
            .replace(/\$\(\(NOW ([+-]) (\d+)\)\)/g, (_, sign: string, offset: string) => String(now + (sign === "-" ? -1 : 1) * Number(offset))),
        ),
      );
    const requestIdOf = (record: { attributes: Array<{ key: string; value: { stringValue?: string } }> }) =>
      record.attributes.find((item) => item.key === "requestId")?.value.stringValue;

    type Span = {
      traceId: string;
      spanId: string;
      parentSpanId?: string;
      startTimeUnixNano: string;
      endTimeUnixNano: string;
      attributes: Array<{ key: string; value: { stringValue?: string } }>;
    };
    const spans: Span[] = traces.resourceSpans[0].scopeSpans[0].spans;
    expect(spans.length).toBeGreaterThanOrEqual(12);
    expect(new Set(spans.map((span) => span.traceId))).toEqual(new Set(["T0", "T1", "T2", "T3", "T4"]));
    const roots = spans.filter((span) => !span.parentSpanId);
    expect(roots).toHaveLength(5);
    expect(roots.every((span) => requestIdOf(span) === span.traceId.replace("T", "R"))).toBe(true);
    const ids = new Set(spans.map((span) => span.spanId));
    expect(ids.size).toBe(spans.length);
    expect(spans.every((span) => !span.parentSpanId || ids.has(span.parentSpanId))).toBe(true);
    expect(spans.every((span) => BigInt(span.endTimeUnixNano) > BigInt(span.startTimeUnixNano))).toBe(true);
    expect(spans.every((span) => BigInt(span.endTimeUnixNano) <= BigInt(now) * 1_000_000n)).toBe(true);

    const records: Array<{ traceId: string; spanId: string; attributes: Span["attributes"] }> = logs.resourceLogs[0].scopeLogs[0].logRecords;
    expect(records.length).toBeGreaterThanOrEqual(4);
    expect(records.every((record) => ids.has(record.spanId) && requestIdOf(record) === record.traceId.replace("T", "R"))).toBe(true);
  });

  test("the agent prompt fills in the endpoints and token, and keeps the token out of commits", () => {
    const prompt = sendDataSnippet("agent", target).code;
    expect(prompt).toContain("OTEL_EXPORTER_OTLP_ENDPOINT=https://otel.loglane.example");
    expect(prompt).toContain("OTEL_EXPORTER_OTLP_HEADERS=x-loglane-token=lli_abc,x-loglane-dataset=checkout-api");
    expect(prompt).toContain("https://events.loglane.example/v1/checkout-api");
    expect(prompt).toContain("Do not commit the token or the API key");
    expect(prompt).toContain("2xx response");
  });

  test("the agent prompt installs the skills and connects the MCP server with the key", () => {
    const prompt = sendDataSnippet("agent", { ...target, mcp: { url: "https://loglane.example/mcp", key: "llk_abc" } }).code;
    expect(prompt).toContain("claude plugin install loglane@loglane");
    expect(prompt).toContain("npx skills add coreplanelabs/loglane");
    expect(prompt).toContain(`claude mcp add --scope user --transport http loglane https://loglane.example/mcp --header "Authorization: Bearer llk_abc"`);
    expect(prompt).toContain("loglane-instrument skill");
    expect(sendDataSnippet("agent", target).code).toContain("Authorization: Bearer <your-api-key>");
  });

  test("the Sentry DSN holds the token, the dataset and the service, on any events endpoint", () => {
    expect(sentryDsn(target)).toBe("https://lli_abc@events.loglane.example/checkout-api/checkout/1");
    expect(sentryDsn({ ...target, endpoints: { ...endpoints, events: "http://localhost:8788/events/" } })).toBe("http://lli_abc@localhost:8788/events/checkout-api/checkout/1");
    expect(sendDataSnippet("sentry", target).code).toContain(`dsn: "${sentryDsn(target)}"`);
  });

  test("the OpenTelemetry snippet sets the endpoint, the headers and the service name", () => {
    const code = sendDataSnippet("opentelemetry", target).code;
    expect(code).toContain(`OTEL_EXPORTER_OTLP_ENDPOINT="https://otel.loglane.example"`);
    expect(code).toContain(`OTEL_EXPORTER_OTLP_HEADERS="x-loglane-token=lli_abc,x-loglane-dataset=checkout-api"`);
    expect(code).toContain(`OTEL_SERVICE_NAME="checkout"`);
  });
});

describe("OpenTelemetry Collector snippet", () => {
  test("adds an otlphttp exporter with the token and dataset headers to every pipeline", () => {
    const snippet = sendDataSnippet("opentelemetry", target, "collector");
    expect(snippet.highlight).toBe("yaml");
    expect(snippet.code).toContain("otlphttp/loglane:\n    endpoint: https://otel.loglane.example");
    expect(snippet.code).toContain("x-loglane-token: lli_abc");
    expect(snippet.code).toContain("x-loglane-dataset: checkout-api");
    for (const pipeline of ["traces", "logs", "metrics"]) {
      expect(snippet.code).toContain(`    ${pipeline}:\n      receivers: [otlp]\n      processors: [batch]\n      exporters: [otlphttp/loglane]`);
    }
    expect(snippet.instruction).toContain("Collector");
  });
});

describe("arrivals", () => {
  const aggregate = (service: string | undefined, value: number) => ({
    value,
    count: value,
    interval: 0,
    sampleInterval: 1,
    groups: service === undefined ? [] : [{ key: "$metadata.service", value: service }],
  });

  test("sums the count per service, drops empty groups and puts the busiest service first", () => {
    const result = {
      calculations: [
        {
          alias: "count",
          calculation: "COUNT",
          series: [],
          aggregates: [aggregate("curl-test", 3), aggregate("checkout", 12), aggregate("curl-test", 2), aggregate("idle", 0), aggregate(undefined, 1)],
        },
      ],
    };
    expect(arrivalsFrom(result as never)).toEqual([
      { id: "checkout", service: "checkout", count: 12 },
      { id: "curl-test", service: "curl-test", count: 5 },
      { id: null, service: "unknown", count: 1 },
    ]);
  });

  test("the total count adds every group, and a missing result counts as none", () => {
    const result = { calculations: [{ alias: "count", calculation: "COUNT", series: [], aggregates: [aggregate(undefined, 4), aggregate("checkout", 3)] }] };
    expect(totalCount(result as never)).toBe(7);
    expect(totalCount(null)).toBe(0);
  });

  test("reads no arrivals from a missing result", () => {
    expect(arrivalsFrom(null)).toEqual([]);
    expect(arrivalsFrom({ calculations: [] } as never)).toEqual([]);
  });

  test("keeps a service named unknown apart from events without a service", () => {
    const result = { calculations: [{ alias: "count", calculation: "COUNT", series: [], aggregates: [aggregate("unknown", 2), aggregate(undefined, 1), aggregate("", 1)] }] };
    expect(arrivalsFrom(result as never)).toEqual([
      { id: "unknown", service: "unknown", count: 2 },
      { id: null, service: "unknown", count: 2 },
    ]);
  });

  test("reads the service ids of the events a lake read returned, null for an event without one", () => {
    const event = (service?: string) => ({ $metadata: { id: "e", service }, dataset: "d", timestamp: 0, source: {} });
    expect(servicesInEvents({ events: { events: [event("checkout"), event("checkout"), event("unknown"), event(), event("")] } } as never)).toEqual(["checkout", "unknown", null]);
    expect(servicesInEvents(null)).toEqual([]);
  });

  test("the lake read asks for each service exactly as stored, and for a null or empty service", () => {
    expect(arrivalFilters(["unknown", " checkout ", null])).toEqual([
      { key: "$metadata.service", type: "string", operation: "eq", value: "unknown" },
      { key: "$metadata.service", type: "string", operation: "eq", value: " checkout " },
      { key: "$metadata.service", type: "string", operation: "is_null" },
      { key: "$metadata.service", type: "string", operation: "eq", value: "" },
    ]);
  });
});

describe("send data status", () => {
  const demo = "curl-test";

  test("waits while nothing arrived", () => {
    expect(sendDataStatus([], [], demo)).toEqual({ state: "waiting" });
  });

  test("events that only the fast count has are on their way, not received", () => {
    expect(sendDataStatus([{ id: demo, service: demo, count: 23 }], [], demo)).toEqual({
      state: "storing",
      text: "Loglane is storing the demo events. They show in Explorer in about 3 minutes.",
    });
    expect(
      sendDataStatus(
        [
          { id: "checkout", service: "checkout", count: 12 },
          { id: demo, service: demo, count: 23 },
          { id: "billing", service: "billing", count: 1 },
        ],
        [],
        demo,
      ),
    ).toEqual({
      state: "storing",
      text: "Loglane is storing 13 events from checkout and 1 other service. They show in Explorer in about 3 minutes.",
    });
  });

  test("says received once the lake returns the events, a real service before the demo", () => {
    expect(sendDataStatus([{ id: demo, service: demo, count: 23 }], [demo], demo)).toEqual({ state: "received", text: "Loglane received the demo events." });
    expect(
      sendDataStatus(
        [
          { id: "checkout", service: "checkout", count: 12 },
          { id: demo, service: demo, count: 23 },
        ],
        [demo, "checkout"],
        demo,
      ),
    ).toEqual({
      state: "received",
      text: "Loglane received 12 events from checkout.",
    });
    expect(
      sendDataStatus(
        [
          { id: "checkout", service: "checkout", count: 1 },
          { id: "billing", service: "billing", count: 4 },
        ],
        ["checkout"],
        demo,
      ),
    ).toEqual({
      state: "received",
      text: "Loglane received 1 event from checkout.",
    });
  });
});

describe("send data status for unusual service names", () => {
  test("a service named unknown is received when the lake returns it, with no unnamed events", () => {
    const arrivals = [{ id: "unknown", service: "unknown", count: 3 }];
    expect(sendDataStatus(arrivals, [], "curl-test").state).toBe("storing");
    expect(sendDataStatus(arrivals, ["unknown"], "curl-test")).toEqual({ state: "received", text: "Loglane received 3 events from unknown." });
    expect(sendDataStatus(arrivals, [null], "curl-test").state).toBe("storing");
  });
});

describe("the agent prompt", () => {
  test("names Loglane and the gRPC endpoint only when there is one", () => {
    const prompt = sendDataSnippet("agent", target).code;
    expect(prompt.startsWith("Send telemetry from this project to Loglane, and connect yourself")).toBe(true);
    expect(prompt).toContain("OTLP gRPC endpoint: otel-grpc.loglane.example:443");
    expect(sendDataSnippet("agent", { ...target, endpoints: { ...endpoints, otlpGrpc: null } }).code).not.toContain("gRPC");
  });
});
