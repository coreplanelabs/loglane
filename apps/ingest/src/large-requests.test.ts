import { expect, test } from "bun:test";
import { opentelemetry } from "@loglane/otel";
import { createTelemetryToken } from "@loglane/store/telemetry-tokens";
import { createUser } from "@loglane/store/users";
import { createWorkspace } from "@loglane/store/workspaces";
import { gzipSync } from "fflate";
import { fakeWorkspaceNamespace } from "../../../packages/durable-workspaces/test/fake-namespace";
import { memoryKv } from "../../../packages/durable-workspaces/test/store";
import { testD1 } from "../../../packages/store/test/d1";
import type { IngestBindings } from "./bindings";
import worker from "./index";

const ctx = { waitUntil: () => {}, passThroughOnException: () => {} } as unknown as ExecutionContext;

// Bindings that hold requests to Cloudflare's limits: 250 Analytics Engine points per invocation, 5 MB per pipeline send.
async function setup(overrides: Record<string, unknown> = {}) {
  const KV = memoryKv();
  const DO_INDEX = testD1("drizzle-index");
  const DB = testD1();
  const user = await createUser({ DB } as never, { email: "ada@example.com", source: "email", emailVerified: true, name: "Ada" });
  const { id: workspaceId } = await createWorkspace({ DB, DO_INDEX } as never, { name: "Acme", slug: "acme", ownerId: user.id });
  const { secret } = await createTelemetryToken({ DB } as never, { workspaceId, name: "t", createdBy: user.id });
  const sends: number[] = [];
  const counts: AnalyticsEngineDataPoint[] = [];
  let points = 0;
  const analytics = (into?: AnalyticsEngineDataPoint[]) => ({
    writeDataPoint: (point: AnalyticsEngineDataPoint) => {
      if (++points > 250) throw new TypeError("Too many Analytics Engine data points in this invocation");
      into?.push(point);
    },
  });
  const env = {
    DB,
    DO_INDEX,
    KV,
    DurableWorkspace: fakeWorkspaceNamespace({ KV, DO_INDEX }),
    INTERNAL_EVENTS: { send: async () => {}, sendBatch: async () => {} },
    TELEMETRY_PIPELINE: {
      send: async (rows: unknown[]) => {
        if (JSON.stringify(rows).length > 5_000_000) throw new Error("Payload too large");
        sends.push(rows.length);
      },
    },
    TELEMETRY_EVENTS: analytics(),
    RECEPTOR_METRICS: analytics(counts),
    ...overrides,
  } as unknown as IngestBindings;
  const post = (url: string, body: Uint8Array | string, headers: Record<string, string>) =>
    worker.fetch(new Request(url, { method: "POST", body: body as BodyInit, headers: { authorization: `Bearer ${secret}`, ...headers } }), env, ctx);
  const stored = () => sends.reduce((a, b) => a + b, 0);
  const counted = (event: string) => counts.filter((point) => point.blobs?.[0] === event).map((point) => point.doubles?.[0]);
  return { post, stored, counted };
}

function histograms(points: number, buckets: number) {
  const now = `${Date.now()}000000`;
  const dataPoints = Array.from({ length: points }, (_, i) => ({
    attributes: ["route", "method", "pod"].map((key) => ({ key, value: { stringValue: `${key}-${i}` } })),
    startTimeUnixNano: now,
    timeUnixNano: now,
    count: String(buckets * 10),
    sum: 1234.5,
    bucketCounts: Array.from({ length: buckets }, () => "10"),
    explicitBounds: Array.from({ length: buckets - 1 }, (_, b) => (b + 1) * 5),
  }));
  return { resourceMetrics: [{ scopeMetrics: [{ metrics: [{ name: "http.server.duration", unit: "ms", histogram: { aggregationTemporality: 2, dataPoints } }] }] }] };
}

const OTEL = "https://otel.logs.example.com/v1/metrics";
const GRPC = "https://otel-grpc.logs.example.com/opentelemetry.proto.collector.metrics.v1.MetricsService/Export";
const grpcFrame = (flag: number, body: Uint8Array) => {
  const frame = new Uint8Array(5 + body.length);
  frame[0] = flag;
  new DataView(frame.buffer).setUint32(1, body.length);
  frame.set(body, 5);
  return frame;
};

test("a large histogram export is stored whole, and counted once", async () => {
  const { post, stored, counted } = await setup();
  const body = gzipSync(new TextEncoder().encode(JSON.stringify(histograms(20_000, 15))));
  const response = await post(OTEL, body, { "content-type": "application/json", "content-encoding": "gzip" });
  expect(response.status).toBe(200);
  expect(await response.text()).toBe("{}");
  expect(stored()).toBe(20_000);
  expect(counted("ingested")).toEqual([20_000]);
  expect(counted("incoming")).toEqual([1]);
});

test("the same export over gRPC is stored whole", async () => {
  const { post, stored } = await setup();
  const type = opentelemetry.proto.collector.metrics.v1.ExportMetricsServiceRequest;
  const body = grpcFrame(1, gzipSync(type.encode(type.fromObject(histograms(9_000, 15))).finish()));
  const response = await post(GRPC, body, { "content-type": "application/grpc" });
  expect(response.status).toBe(200);
  expect(stored()).toBe(9_000);
});

test("many tiny events, whose rows are far larger than they are, are split across pipeline sends", async () => {
  const { post, stored } = await setup();
  const response = await post("https://events.logs.example.com/v1/app", JSON.stringify(Array.from({ length: 40_000 }, () => ({ a: 1 }))), {});
  expect(response.status).toBe(202);
  expect(stored()).toBe(40_000);
});

test("a temporary failure is a retryable 503 on every receptor", async () => {
  const down = {
    limit: async () => {
      throw new Error("Network connection lost");
    },
  };
  const { post } = await setup({ TOKEN_RATE_LIMITER: down });
  const body = JSON.stringify(histograms(1, 2));
  expect((await post(OTEL, body, { "content-type": "application/json" })).status).toBe(503);
  expect((await post("https://events.logs.example.com/v1/app", '{"a":1}', {})).status).toBe(503);
  const grpc = await post(GRPC, grpcFrame(0, new Uint8Array()), { "content-type": "application/grpc" });
  expect([grpc.status, grpc.headers.get("grpc-status")]).toEqual([503, "14"]);
});

test("a gRPC body that cannot be decompressed is not retried", async () => {
  const { post } = await setup();
  expect((await post(GRPC, grpcFrame(1, new Uint8Array([1, 2, 3, 4])), { "content-type": "application/grpc" })).status).toBe(200);
});

test("the export is still accepted when Analytics Engine refuses its points", async () => {
  const refuses = {
    writeDataPoint: () => {
      throw new TypeError("refused");
    },
  };
  const { post, stored } = await setup({ TELEMETRY_EVENTS: refuses, RECEPTOR_METRICS: refuses });
  expect((await post(OTEL, JSON.stringify(histograms(3, 2)), { "content-type": "application/json" })).status).toBe(200);
  expect(stored()).toBe(3);
});
