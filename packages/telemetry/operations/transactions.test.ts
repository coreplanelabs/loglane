import { expect, test } from "bun:test";
import { getTransactionMetadata } from "./transactions";

const span = (source: Record<string, string>) => getTransactionMetadata({ source, dataset: { slug: "otel" }, type: "span", entrypoint: "" })._transactionName;

test("a route the span's name already holds is not repeated", () => {
  expect(span({ name: "POST /api/checkout", "http.route": "/api/checkout" })).toBe("POST /api/checkout");
});

test("a route the name does not hold is added after it", () => {
  expect(span({ name: "POST", "http.route": "/api/checkout" })).toBe("POST /api/checkout");
});

const workerRequest = { "faas.trigger": "http", "cloud.provider": "cloudflare", "faas.name": "shop", "url.full": "https://shop.example/cart?id=1" };

test("a Worker's log takes the name its request's span has", () => {
  const log = (source: Record<string, string>) => getTransactionMetadata({ source, dataset: { slug: "otel" }, type: "log", entrypoint: "" });
  expect(span({ ...workerRequest, name: "GET", "http.request.method": "GET" })).toBe("GET https://shop.example/cart");
  expect(log({ ...workerRequest, "http.request.method": "GET" })).toEqual({
    _transactionName: "GET https://shop.example/cart",
    _transactionJSON: JSON.stringify({ "faas.name": "shop", "url.full": "https://shop.example/cart?id=1" }),
  });
  expect(log(workerRequest)._transactionName).toBe("https://shop.example/cart");
});
