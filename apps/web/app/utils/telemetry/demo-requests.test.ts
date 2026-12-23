import { expect, test } from "bun:test";
import { demoRequests } from "./demo-requests";

const requests = demoRequests();
const spans = requests.flatMap((request) => request.spans);
const checkout = requests.find((request) => request.spans[0]?.name === "POST /api/checkout");

test("every child starts and ends inside its parent", () => {
  const byId = new Map(spans.map((span) => [span.spanId, span]));
  for (const span of spans) {
    const parent = span.parentSpanId ? byId.get(span.parentSpanId) : null;
    if (!parent) continue;
    expect(span.startMs).toBeGreaterThanOrEqual(parent.startMs);
    expect(span.endMs).toBeLessThanOrEqual(parent.endMs);
  }
});

test("the five requests arrive one after the other, all before the command runs", () => {
  expect(requests.map((request) => request.spans[0]?.name)).toEqual([
    "GET /api/search",
    "GET /api/products/:id",
    "POST /api/cart/items",
    "POST /api/checkout",
    "POST /api/webhooks/stripe",
  ]);
  for (const [index, request] of requests.entries()) {
    const next = requests[index + 1];
    if (next) expect(Math.max(...request.spans.map((span) => span.endMs))).toBeLessThan(next.spans[0]?.startMs ?? 0);
  }
  expect(Math.max(...spans.map((span) => span.endMs))).toBeLessThanOrEqual(0);
  expect(checkout?.spans.length).toBeGreaterThanOrEqual(10);
});

test("every log belongs to a span of its request and falls inside it", () => {
  for (const request of requests) {
    expect(request.logs.length).toBeGreaterThan(0);
    for (const log of request.logs) {
      const owner = request.spans.find((span) => span.spanId === log.spanId);
      expect(owner).toBeDefined();
      expect(log.atMs).toBeGreaterThanOrEqual(owner?.startMs ?? Number.POSITIVE_INFINITY);
      expect(log.atMs).toBeLessThanOrEqual(owner?.endMs ?? Number.NEGATIVE_INFINITY);
    }
  }
});
