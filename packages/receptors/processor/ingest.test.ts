import { beforeEach, describe, expect, mock, test } from "bun:test";
import type { TelemetryReceptorsMetrics } from "../metrics";
import type { HTTPIngestData, HttpEvent, HttpSource } from "../models/http";
import { FAST_PATH_ABSENT, FAST_PATH_BLOBS, FAST_PATH_DOUBLES, TelemetryFastPath } from "./fast-path";
import type { TelemetryLakeRow } from "./lake";

mock.module("@loglane/core/logger", () => ({ error: mock(), info: mock(), warn: mock() }));
const { ingestHttp } = await import("./index");
const { TelemetryReceptorsMetrics: ReceptorsMetrics } = await import("../metrics");

const send = mock(async (_rows: Record<string, unknown>[]) => {});
const writeDataPoint = mock((_point: AnalyticsEngineDataPoint) => {});
const env = { TELEMETRY_PIPELINE: { send } };
const metrics = { received: mock(), dropped: mock(), ingested: mock(), rateLimited: mock() } as unknown as TelemetryReceptorsMetrics;

beforeEach(() => {
  send.mockClear();
  writeDataPoint.mockClear();
});

async function ingest(source: HttpSource, events: unknown[]) {
  const fastPath = new TelemetryFastPath({ writeDataPoint });
  const data: HTTPIngestData = { dataset: { slug: "logs" }, workspaceId: "ws_1", tokenId: "tok_1", events: events as HttpEvent[], source, headers: null };
  await ingestHttp(env as never, metrics, fastPath, data);
  fastPath.flush();
  const rows = send.mock.calls.flatMap(([batch]) => batch) as unknown as TelemetryLakeRow[];
  const points = writeDataPoint.mock.calls.map(([point]) => point);
  return { rows, points };
}

const blob = (point: AnalyticsEngineDataPoint | undefined, name: (typeof FAST_PATH_BLOBS)[number]) => point?.blobs?.[FAST_PATH_BLOBS.indexOf(name)];
const double = (point: AnalyticsEngineDataPoint | undefined, name: (typeof FAST_PATH_DOUBLES)[number]) => point?.doubles?.[FAST_PATH_DOUBLES.indexOf(name)];

const secretLine = 'prefix {"password":"test-secret","message":"oops"}';
const nowSeconds = Date.now() / 1000;

describe("credential redaction", () => {
  const adapters: Array<[HttpSource, unknown]> = [
    ["http", { password: "test-secret", message: "oops" }],
    ["http/vector", { message: secretLine, timestamp: new Date().toISOString(), password: "test-secret" }],
    ["http/fluent/docker", { log: secretLine, password: "test-secret" }],
    ["http/fluent/k8s", { log: secretLine, date: nowSeconds, kubernetes: { container_name: "api", namespace_name: "prod", labels: { password: "test-secret" } } }],
    [
      "http/fluent/ecs-logs",
      {
        log: '{"password":"test-secret","message":"oops"}',
        date: nowSeconds,
        source: "stdout",
        container_id: "c",
        container_name: "api",
        ecs_cluster: "prod",
        ecs_task_arn: "arn:aws:ecs:us-east-1:123456789012:task/prod/abc",
        ecs_task_definition: "api:1",
      },
    ],
  ];

  for (const [source, event] of adapters) {
    test(`the ${source} adapter never stores a credential value`, async () => {
      const { rows, points } = await ingest(source, [event]);
      expect(rows).toHaveLength(1);
      expect(JSON.stringify(rows)).not.toContain("test-secret");
      expect(JSON.stringify(points)).not.toContain("test-secret");
      expect(rows[0]?.attrNames.some((name) => name.toLowerCase().endsWith("password"))).toBe(true);
    });
  }

  test("an ECS line that parses as JSON does not keep the raw log string", async () => {
    const [, ecs] = adapters[4] as [HttpSource, unknown];
    const { rows } = await ingest("http/fluent/ecs-logs", [ecs]);
    expect(rows[0]?.attrNames).not.toContain("log");
    expect(rows[0]?.attrNames).toContain("message");
  });
});

describe("Entry field names", () => {
  test("an HTTP event keeps its level, error and duration as fixed fields in both stores", async () => {
    const { rows, points } = await ingest("http", [{ message: "boom", level: "error", duration: 123 }]);
    expect(rows[0]).toMatchObject({ workspaceId: "ws_1", dataset: "logs", level: "error", error: "boom", durationMs: 123, traceDurationMs: 123 });
    expect(Object.keys(rows[0] ?? {})[0]).toBe("workspaceId");
    expect(points[0]?.indexes).toEqual(["ws_1"]);
    expect(blob(points[0], "dataset")).toBe("logs");
    expect(blob(points[0], "level")).toBe("error");
    expect(double(points[0], "durationMs")).toBe(123);
    expect(double(points[0], "isError")).toBe(1);
  });

  for (const [source, event] of [
    ["http/vector", { message: '{"level":"error","message":"disk full"}', timestamp: new Date().toISOString() }],
    ["http/fluent/k8s", { log: '{"level":"error","message":"disk full"}', date: nowSeconds, kubernetes: { container_name: "api", namespace_name: "prod" } }],
    ["http/fluent/docker", { log: '{"level":"error","message":"disk full"}' }],
  ] as Array<[HttpSource, unknown]>) {
    test(`the ${source} adapter writes an error line to the fixed level and error fields`, async () => {
      const { rows, points } = await ingest(source, [event]);
      expect(rows[0]).toMatchObject({ level: "error", error: "disk full" });
      expect(rows[0]?.attrNames).not.toContain("error");
      expect(double(points[0], "isError")).toBe(1);
    });
  }

  test("an event without a duration stores no duration in the lake and the absent value in Analytics Engine", async () => {
    const { rows, points } = await ingest("http", [{ message: "ok" }, { message: "instant", duration: 0 }]);
    expect(rows[0]?.durationMs).toBeUndefined();
    expect(double(points[0], "durationMs")).toBe(FAST_PATH_ABSENT);
    expect(double(points[0], "statusCode")).toBe(FAST_PATH_ABSENT);
    expect(rows[1]?.durationMs).toBe(0);
    expect(double(points[1], "durationMs")).toBe(0);
  });
});

describe("text events", () => {
  test("a line of text is stored as the message, not as one attribute per character", async () => {
    const { rows, points } = await ingest("http", ["plain text line"]);
    expect(rows[0]).toMatchObject({ message: "plain text line" });
    expect(rows[0]?.attrNames).toEqual(["message"]);
    expect(blob(points[0], "message")).toBe("plain text line");
  });

  test("a syslog line takes the same path", async () => {
    const { rows } = await ingest("syslog", ["<34>Oct 11 22:14:15 host app: started"]);
    expect(rows[0]?.message).toBe("<34>Oct 11 22:14:15 host app: started");
  });
});

describe("ingested points", () => {
  const metricPoint = mock((_point: AnalyticsEngineDataPoint) => {});
  const realMetrics = new ReceptorsMetrics({ RECEPTOR_METRICS: { writeDataPoint: metricPoint }, CF_VERSION_METADATA: { id: "v" } } as never, "http");
  const ingestedPoints = () => metricPoint.mock.calls.map(([point]) => point).filter((point) => point.blobs?.[0] === "ingested");
  const data = (events: unknown[]): HTTPIngestData => ({
    dataset: { slug: "logs" },
    workspaceId: "ws_1",
    tokenId: "tok_1",
    events: events as HttpEvent[],
    source: "http",
    headers: null,
  });

  beforeEach(() => {
    metricPoint.mockClear();
    send.mockReset();
    send.mockResolvedValue(undefined);
  });

  test("a stored batch writes one ingested point with the token id and the stored row count", async () => {
    await ingestHttp(env as never, realMetrics, new TelemetryFastPath({ writeDataPoint }), data([{ message: "a" }, { message: "b" }]));
    realMetrics.flush();
    expect(ingestedPoints()).toEqual([expect.objectContaining({ doubles: [2], blobs: expect.arrayContaining(["ingested", "tok_1", "logs"]) })]);
  });

  test("metric points are indexed by the token's workspace once it is known", () => {
    const scoped = new ReceptorsMetrics({ RECEPTOR_METRICS: { writeDataPoint: metricPoint } } as never, "http");
    scoped.invalidToken();
    scoped.forWorkspace("ws_1");
    scoped.incoming();
    scoped.flush();
    expect(metricPoint.mock.calls.map(([point]) => point.indexes)).toEqual([["unknown"], ["ws_1"]]);
  });

  test("a batch the pipeline refuses does not count", async () => {
    send.mockRejectedValueOnce(new TypeError("Pipeline unavailable"));
    await expect(ingestHttp(env as never, realMetrics, new TelemetryFastPath({ writeDataPoint }), data([{ message: "a" }]))).rejects.toThrow("Pipeline unavailable");
    realMetrics.flush();
    expect(ingestedPoints()).toEqual([]);
  });
});

describe("timestamps", () => {
  const seconds = Math.floor(Date.now() / 1000);
  for (const [unit, timestamp] of [
    ["seconds", seconds],
    ["fractional seconds", seconds + 0.25],
    ["milliseconds", seconds * 1000],
    ["microseconds", seconds * 1e6],
    ["nanoseconds", seconds * 1e9],
    ["seconds as text", String(seconds)],
  ] as Array<[string, unknown]>) {
    test(`an epoch in ${unit} is read as that moment`, async () => {
      const { rows } = await ingest("http", [{ message: "a", timestamp }]);
      expect(Math.floor(Date.parse(rows[0]?.timestamp ?? "") / 1000)).toBe(seconds);
    });
  }

  test("the caller is told how many events were refused for their timestamp", async () => {
    const data = { dataset: { slug: "logs" }, workspaceId: "ws_1", tokenId: "tok_1", source: "http" as const, headers: null };
    const events = [{ message: "a" }, { message: "old", timestamp: "2020-01-01T00:00:00Z" }] as unknown as HttpEvent[];
    expect(await ingestHttp(env as never, metrics, new TelemetryFastPath({ writeDataPoint }), { ...data, events })).toBe(1);
  });
});

describe("ECS logs", () => {
  const line = { log: "started", date: nowSeconds, source: "stdout", container_name: "api", ecs_cluster: "prod", ecs_task_definition: "api:1" };

  test("a task in another AWS partition, without an ARN, or without a message is kept", async () => {
    const { rows } = await ingest("http/fluent/ecs-logs", [
      { ...line, ecs_task_arn: "arn:aws-cn:ecs:cn-north-1:123456789012:task/prod/abc" },
      { ...line, ecs_task_arn: "arn:aws-us-gov:ecs:us-gov-west-1:123456789012:task/prod/abc" },
      line,
      { ...line, log: undefined },
      { log: "bare" },
    ]);
    expect(rows).toHaveLength(5);
    expect(rows[2]?.message).toBe("started");
  });

  test("an event that cannot be read does not take the batch with it", async () => {
    const { rows } = await ingest("http/fluent/ecs-logs", [null, line]);
    expect(rows).toHaveLength(1);
  });
});
