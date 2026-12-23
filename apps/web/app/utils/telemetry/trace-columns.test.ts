import { expect, test } from "bun:test";
import type { TelemetryEvent } from "./results";
import { spanAttributeKeys, spanColumnValue } from "./trace-columns";

function event(source: TelemetryEvent["source"], meta: Partial<TelemetryEvent["$metadata"]> = {}): TelemetryEvent {
  return { $metadata: { id: "a", type: "span", spanId: "a", ...meta }, dataset: "otel", timestamp: 0, source };
}

test("lists every key that holds a value on any span, attributes before the span's own fields", () => {
  const keys = spanAttributeKeys([event({ "http.route": "/purchase", "http.status_code": 200, empty: "" }, { service: "api" }), event({ "db.system": "postgresql" })]);
  expect(keys).toEqual(["db.system", "http.route", "http.status_code", "$metadata.id", "$metadata.service", "$metadata.spanId", "$metadata.type"]);
});

test("reads a column from the span's attributes or its own fields", () => {
  const span = event({ "http.route": "/purchase", "http.status_code": 200, cold: false }, { service: "api" });
  expect(spanColumnValue(span, "http.route")).toBe("/purchase");
  expect(spanColumnValue(span, "http.status_code")).toBe("200");
  expect(spanColumnValue(span, "cold")).toBe("false");
  expect(spanColumnValue(span, "$metadata.service")).toBe("api");
  expect(spanColumnValue(span, "missing.key")).toBe("");
});
