import { expect, test } from "bun:test";
import type { TelemetryEvent } from "./results";
import { buildDiagram } from "./trace-diagram";
import { buildWaterfall } from "./trace-waterfall";

function span(spanId: string, parentSpanId: string | undefined, start: number, end: number, source: TelemetryEvent["source"] = {}, error?: string): TelemetryEvent {
  return {
    $metadata: { id: spanId, type: "span", spanId, parentSpanId, startTime: start, endTime: end, spanName: spanId, error, service: "api" },
    dataset: "otel",
    timestamp: start,
    source,
  };
}

const s3 = { "rpc.system": "aws-api", "rpc.service": "S3", "rpc.method": "PutObject", "aws.s3.bucket": "storage" };

test("merges sibling spans that make the same call and counts them on the edge", () => {
  const { spans } = buildWaterfall([
    span("root", undefined, 0, 100),
    span("put-1", "root", 10, 30, s3),
    span("put-2", "root", 40, 80, s3, "Access denied"),
    span("other", "root", 20, 25),
  ]);
  const { nodes, edges } = buildDiagram(spans);

  const put = nodes.find((node) => node.spanIds.includes("put-1"));
  expect(put).toMatchObject({ count: 2, errorCount: 1, error: "Access denied", minDurationMs: 20, maxDurationMs: 40, avgDurationMs: 30, spanIds: ["put-1", "put-2"] });
  expect(nodes).toHaveLength(3);
  expect(edges.map((edge) => [edge.source, edge.target, edge.count])).toEqual([
    ["root", "put-1", 2],
    ["root", "other", 1],
  ]);
});

test("puts each level of the tree on its own row, children centred under the parent", () => {
  const { spans } = buildWaterfall([span("root", undefined, 0, 100), span("a", "root", 0, 10), span("b", "root", 10, 20), span("c", "a", 0, 5)]);
  const { nodes } = buildDiagram(spans);
  const at = (id: string) => nodes.find((node) => node.id === id);
  expect(at("root")?.y).toBe(0);
  expect(at("a")?.y).toBe(at("b")?.y);
  expect(at("c")?.y).toBeGreaterThan(at("a")?.y ?? 0);
  expect(at("c")?.x).toBe(at("a")?.x);
  expect(at("root")?.x).toBe(((at("a")?.x ?? 0) + (at("b")?.x ?? 0)) / 2);
});
