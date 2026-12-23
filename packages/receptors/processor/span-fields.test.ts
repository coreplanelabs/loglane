import { describe, expect, test } from "bun:test";
import { spanFields } from "./span-fields";

const row = (attrs: Record<string, string>, extra: { parentSpanId?: string; path?: string; method?: string } = { parentSpanId: "p1" }) => ({
  attrNames: Object.keys(attrs),
  attrValues: Object.values(attrs),
  ...extra,
});

describe("spanFields", () => {
  test("a written kind wins, with the SPAN_KIND_ prefix dropped", () => {
    expect(spanFields(row({ "span.kind": "SPAN_KIND_CLIENT" })).kind).toBe("client");
    expect(spanFields(row({ kind: "consumer", "http.route": "/a" })).kind).toBe("consumer");
  });
  test("an unknown written kind falls through to inference", () => {
    expect(spanFields(row({ kind: "weird", "http.route": "/a" })).kind).toBe("server");
  });
  test("infers the kind from the semantic conventions", () => {
    expect(spanFields(row({}, {})).kind).toBe("server");
    expect(spanFields(row({ "http.route": "/x" })).kind).toBe("server");
    expect(spanFields(row({ "db.system": "postgresql" })).kind).toBe("client");
    expect(spanFields(row({ "messaging.system": "kafka", "messaging.operation.type": "Process" })).kind).toBe("consumer");
    expect(spanFields(row({ "messaging.system": "kafka" })).kind).toBe("producer");
    expect(spanFields(row({ "url.full": "https://api.stripe.com/v1" })).kind).toBe("client");
    expect(spanFields(row({ "rpc.system": "grpc", "server.address": "auth" })).kind).toBe("client");
    expect(spanFields(row({ "rpc.system": "grpc" })).kind).toBe("internal");
    expect(spanFields(row({})).kind).toBe("internal");
  });
  test("route and method fall back to the fixed path and method", () => {
    expect(spanFields(row({ "http.route": "/users/:id", "url.path": "/users/4" })).route).toBe("/users/:id");
    expect(spanFields(row({}, { parentSpanId: "p", path: "/raw", method: "GET" }))).toMatchObject({ route: "/raw", method: "GET" });
    expect(spanFields(row({ "http.request.method": "POST" }, { parentSpanId: "p", method: "GET" })).method).toBe("POST");
  });
  test("dependency target type, target and system", () => {
    expect(spanFields(row({ "db.system": "postgresql", "db.name": "shop" }))).toMatchObject({ targetType: "database", target: "shop", system: "postgresql" });
    expect(spanFields(row({ "messaging.system": "sqs", "messaging.destination.name": "orders" }))).toMatchObject({ targetType: "queue", target: "orders", system: "sqs" });
    // A model provider is a system, under its current key or the older one: after a database or queue, before RPC.
    expect(spanFields(row({ "gen_ai.provider.name": "anthropic" })).system).toBe("anthropic");
    expect(spanFields(row({ "gen_ai.system": "openai" })).system).toBe("openai");
    expect(spanFields(row({ "rpc.system": "aws-api", "gen_ai.system": "aws.bedrock" })).system).toBe("aws.bedrock");
    expect(spanFields(row({ "rpc.system": "grpc", "rpc.service": "Auth" }))).toMatchObject({ targetType: "rpc", target: "Auth", system: "grpc" });
    expect(spanFields(row({ "url.full": "https://api.stripe.com/v1/charges" }))).toMatchObject({ targetType: "http", target: "api.stripe.com" });
    expect(spanFields(row({ "server.address": "payments" }))).toMatchObject({ targetType: "http", target: "payments" });
    expect(spanFields(row({}))).toMatchObject({ targetType: undefined, target: undefined, system: undefined });
  });
  test("the first of a repeated attribute counts, and an empty one is kept", () => {
    expect(spanFields({ attrNames: ["http.route", "http.route"], attrValues: ["/a", "/b"], parentSpanId: "p" }).route).toBe("/a");
    expect(spanFields(row({ "http.route": "", "url.path": "/b" })).route).toBe("");
  });
  test("long values are bounded", () => {
    expect(spanFields(row({ "http.route": "x".repeat(2000) })).route).toHaveLength(512);
  });
});
