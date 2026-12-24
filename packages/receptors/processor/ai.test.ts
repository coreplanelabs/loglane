import { beforeEach, describe, expect, mock, test } from "bun:test";
import type { AiRecord } from "@loglane/telemetry/ai";
import { DEFAULT_DATASET_SETTINGS, type DatasetSettings } from "@loglane/telemetry/datasets";
import type { Entry } from "@loglane/telemetry/models";
import type { TelemetryReceptorsMetrics } from "../metrics";
import { AI_BLOBS, AI_DOUBLES, type AiBlob, type AiDouble } from "./ai";
import { AI_POINTS_PER_REQUEST, FAST_PATH_POINTS_PER_REQUEST, TelemetryFastPath } from "./fast-path";
import type { TelemetryLakeRow } from "./lake";

mock.module("@loglane/core/logger", () => ({ error: mock(), info: mock(), warn: mock() }));
const { ingest } = await import("./index");

const metrics = { received: mock(), dropped: mock(), ingested: mock() } as unknown as TelemetryReceptorsMetrics;
const objects = new Map<string, string>();
let points: AnalyticsEngineDataPoint[] = [];
let eventPoints: AnalyticsEngineDataPoint[] = [];
let rows: TelemetryLakeRow[] = [];
beforeEach(() => {
  objects.clear();
  points = [];
  eventPoints = [];
  rows = [];
});

const input = (text: string) => JSON.stringify([{ role: "user", parts: [{ type: "text", content: text }] }]);
const chat = {
  "gen_ai.operation.name": "chat",
  "gen_ai.provider.name": "openai",
  "gen_ai.request.model": "gpt-6-luna",
  "gen_ai.usage.input_tokens": 1000,
  "gen_ai.usage.output_tokens": 200,
};
function span(spanId: string, attributes: Record<string, unknown>, extra: Partial<Entry> = {}): Entry {
  return {
    _dataset: "otel",
    _type: "span",
    _timestamp: Date.now(),
    _insertId: spanId,
    _traceId: "trace1",
    _spanId: spanId,
    _service: "bot",
    _durationMs: 5,
    _source: { ...attributes },
    ...extra,
  };
}
async function run(
  entries: Entry[],
  settings: Partial<DatasetSettings> | null = {},
  bucket: Partial<R2Bucket> = { put: (async (key: string, body: string) => void objects.set(key, body)) as never },
) {
  const env = { TELEMETRY_PIPELINE: { send: async (batch: unknown[]) => void rows.push(...(batch as TelemetryLakeRow[])) }, AI_CONTENT: bucket };
  const fastPath = new TelemetryFastPath({ writeDataPoint: (point) => void eventPoints.push(point as AnalyticsEngineDataPoint) }, undefined, {
    writeDataPoint: (point) => void points.push(point as AnalyticsEngineDataPoint),
  });
  const dataset = { slug: "otel", settings: settings ? { ...DEFAULT_DATASET_SETTINGS, ...settings } : undefined };
  await ingest(env as never, metrics, fastPath, { dataset, workspaceId: "ws_1", tokenId: "t", events: [], source: "otel/traces" } as never, entries);
  fastPath.flush();
}
const records = () => [...objects.values()].flatMap((body) => (JSON.parse(body) as { spans: AiRecord[] }).spans);
const attribute = (row: TelemetryLakeRow | undefined, name: string) => row?.numAttrValues[row.numAttrNames.indexOf(name)] ?? row?.attrValues[row.attrNames.indexOf(name)];
const blob = (point: AnalyticsEngineDataPoint | undefined, name: AiBlob) => point?.blobs?.[AI_BLOBS.indexOf(name)];
const double = (point: AnalyticsEngineDataPoint | undefined, name: AiDouble) => point?.doubles?.[AI_DOUBLES.indexOf(name)] as number;

describe("AI spans at ingest", () => {
  test("a long prompt is kept whole beside the lake, with the call's cost on the event and in Analytics Engine", async () => {
    const long = `Why? ${"word ".repeat(40_000)}end`;
    await run([span("s1", { ...chat, "gen_ai.input.messages": input(long), "gen_ai.conversation.id": "c1" })]);
    expect([...objects.keys()]).toEqual(["ai/ws_1/trace1/s1-1.json"]);
    expect(records()[0]?.content?.["gen_ai.input.messages"]).toBe(input(long));
    expect(attribute(rows[0], "$ai.cost")).toBeCloseTo(0.0002, 10);
    expect(attribute(rows[0], "$ai.totalTokens")).toBe(1200);
    expect(String(attribute(rows[0], "gen_ai.input.messages")).length).toBe(2048);
    expect(blob(points[0], "conversation")).toBe("c1");
    expect(blob(points[0], "preview")).toStartWith("Why? word");
    expect(double(points[0], "cost")).toBeCloseTo(0.0002, 10);
    expect(points[0]?.indexes).toEqual(["ws_1"]);
    expect(points[0]?.blobs?.length).toBeLessThanOrEqual(20);
  });

  test("an agent's repeated tokens are counted once, and its spans take its name, conversation and user", async () => {
    await run([
      span("agent", { ...chat, "gen_ai.operation.name": "invoke_agent", "gen_ai.agent.name": "support", "gen_ai.conversation.id": "c1", "user.id": "u1" }),
      span("step", { "code.function": "loop" }, { _parentSpanId: "agent" }),
      span("call", chat, { _parentSpanId: "step" }),
      span("tool", { "gen_ai.operation.name": "execute_tool", "gen_ai.tool.name": "refund" }, { _parentSpanId: "step", _error: "Declined" }),
    ]);
    expect(points).toHaveLength(3);
    expect(points.reduce((sum, point) => sum + double(point, "inputTokens"), 0)).toBe(1000);
    for (const point of points) expect([blob(point, "agent"), blob(point, "conversation"), blob(point, "user")]).toEqual(["support", "c1", "u1"]);
    expect(double(points[2], "isError")).toBe(1);
  });

  test("secrets are scrubbed anywhere in a prompt, by shape and by name", async () => {
    const key = `sk-proj-${"a1B2".repeat(8)}`;
    const text = `${"lorem ipsum ".repeat(3_000)}${key} and more`;
    // Across every place a scan could be cut.
    const across = `${"x".repeat(16 * 1024 - 20)} ${key}`;
    await run([
      span("s1", { ...chat, "gen_ai.input.messages": input(text), "gen_ai.output.messages": input(across) }),
      span("s2", {
        "gen_ai.operation.name": "execute_tool",
        "gen_ai.tool.call.arguments": JSON.stringify({ user: "ada", password: "hunter2", nested: JSON.stringify({ api_key: "zzz-top" }) }),
      }),
    ]);
    const kept = JSON.stringify([...objects.values(), rows, points]);
    expect(kept).not.toContain(key);
    expect(kept).not.toContain("hunter2");
    expect(kept).not.toContain("zzz-top");
    expect(kept).toContain("ada");
    expect(records()[0]?.content?.["gen_ai.input.messages"]).toContain("and more");
  });

  test("a rule that removes a prompt removes the whole of it", async () => {
    await run([span("s1", { ...chat, "gen_ai.input.messages": input("private") })], {
      rules: [{ id: "r", name: "", enabled: true, when: [], action: "remove", keys: ["gen_ai.input.*"] }],
    });
    expect(JSON.stringify([...objects.values(), rows, points])).not.toContain("private");
  });

  test("a dataset that keeps no prompts stores none anywhere, and still counts cost", async () => {
    await run([span("s1", { ...chat, "gen_ai.input.messages": input("private"), "gen_ai.prompt.0.content": "private" })], { aiContent: false });
    expect(JSON.stringify([...objects.values(), rows, points])).not.toContain("private");
    expect(records()[0]?.cost).toBeCloseTo(0.0002, 10);
  });

  test("when the dataset's settings cannot be read, whole prompts are not kept", async () => {
    await run([span("s1", { ...chat, "gen_ai.input.messages": input("hello") })], null);
    expect(records()[0]?.content).toBeUndefined();
  });

  test("prompts that cannot be stored do not lose the events", async () => {
    await run([span("s1", chat)], {}, { put: (async () => Promise.reject(new Error("R2 is down"))) as never });
    expect(rows).toHaveLength(1);
    expect(points).toHaveLength(1);
  });

  test("a large export keeps its totals within the points a request may write", async () => {
    await run(Array.from({ length: 600 }, (_, i) => span(`s${i}`, i % 3 ? chat : { "gen_ai.operation.name": "execute_tool", "gen_ai.tool.name": "t" })));
    expect(points.length).toBeLessThanOrEqual(AI_POINTS_PER_REQUEST);
    expect(points.length + eventPoints.length).toBeLessThanOrEqual(FAST_PATH_POINTS_PER_REQUEST);
    expect(points.reduce((sum, point) => sum + double(point, "inputTokens") * double(point, "weight"), 0)).toBeCloseTo(400_000, 3);
    expect(points.reduce((sum, point) => sum + double(point, "weight"), 0)).toBeCloseTo(600, 6);
  });

  test("ordinary spans write nothing about AI", async () => {
    await run([span("s1", { "http.route": "/", "session.id": "x" })]);
    expect(objects.size + points.length).toBe(0);
    expect(rows[0]?.attrNames.some((name) => name.startsWith("$ai."))).toBe(false);
  });
});
