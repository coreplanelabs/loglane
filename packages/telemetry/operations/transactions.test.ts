import { expect, test } from "bun:test";
import { getTransactionMetadata } from "./transactions";

const span = (source: Record<string, string>) => getTransactionMetadata({ source, dataset: { slug: "otel" }, type: "span", entrypoint: "" })._transactionName;

test("a route the span's name already holds is not repeated", () => {
  expect(span({ name: "POST /api/checkout", "http.route": "/api/checkout" })).toBe("POST /api/checkout");
});

test("a route the name does not hold is added after it", () => {
  expect(span({ name: "POST", "http.route": "/api/checkout" })).toBe("POST /api/checkout");
});
