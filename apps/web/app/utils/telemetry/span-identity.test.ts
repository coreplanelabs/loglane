import { expect, test } from "bun:test";
import type { TelemetryEvent } from "./results";
import { mapNodeLogo, spanIdentity } from "./span-identity";

function span(source: TelemetryEvent["source"], meta: Partial<TelemetryEvent["$metadata"]> = {}): TelemetryEvent {
  return { $metadata: { id: "s", type: "span", ...meta }, dataset: "otel", timestamp: 0, source };
}

test("names an AWS SDK call after the service, the operation and the resource", () => {
  expect(spanIdentity(span({ "rpc.system": "aws-api", "rpc.service": "S3", "rpc.method": "PutObject", "aws.s3.bucket": "pokedex-storage" }))).toEqual({
    logo: "AwsS3",
    prefix: "PutObject",
    name: "S3",
    detail: "pokedex-storage",
  });
  expect(spanIdentity(span({ "rpc.system": "aws-api", "rpc.service": "DynamoDB", "rpc.method": "GetItem", "aws.dynamodb.table_names.0": "projections" })).logo).toBe("AwsDynamodb");
});

test("gives an outgoing call to a known API that API's logo", () => {
  const identity = spanIdentity(span({ kind: "client", "http.request.method": "GET", "url.full": "https://api.stripe.com/v1/charges/ch_1" }));
  expect(identity).toEqual({ logo: "Stripe", prefix: "GET", name: "/v1/charges/ch_1", detail: "Stripe" });
});

test("names an unknown outgoing call after its host, in red when it failed", () => {
  const ok = spanIdentity(span({ kind: "client", "http.request.method": "POST", "url.full": "https://payments.example.com/charge", "http.response.status_code": 200 }));
  expect(ok).toEqual({ logo: "Http", prefix: "POST", name: "payments.example.com", detail: "/charge" });
  const failed = spanIdentity(span({ kind: "client", "http.request.method": "POST", "url.full": "https://payments.example.com/charge", "http.response.status_code": 402 }));
  expect(failed.logo).toBe("HttpRed");
});

test("names a database call after the operation and the table", () => {
  expect(spanIdentity(span({ "db.system": "postgresql", "db.operation.name": "SELECT", "db.collection.name": "inventory", "db.query.text": "SELECT * FROM inventory" }))).toEqual({
    logo: "Postgresql",
    prefix: "SELECT",
    name: "inventory",
    detail: "SELECT * FROM inventory",
  });
  expect(spanIdentity(span({ "db.system": "redis" }, { spanName: "get" })).logo).toBe("Redis");
});

test("gives a server span the framework logo from its instrumentation scope", () => {
  expect(spanIdentity(span({ "scope.name": "@hono/otel", "http.request.method": "GET", "http.route": "/pokemon/:id" }))).toEqual({
    logo: "Hono",
    prefix: "GET",
    name: "/pokemon/:id",
    detail: "",
  });
  expect(spanIdentity(span({ "http.request.method": "POST", "http.route": "/checkout" }, { spanName: "POST /checkout" })).logo).toBe("Http");
});

test("falls back to the SDK language, then to OpenTelemetry", () => {
  expect(spanIdentity(span({ "telemetry.sdk.language": "python" }, { spanName: "compute" }))).toEqual({ logo: "Python", prefix: "", name: "compute", detail: "" });
  expect(spanIdentity(span({}, { spanName: "work" })).logo).toBe("Opentelemetry");
});

test("names a gRPC call, a GraphQL operation and a model call after what they called", () => {
  expect(spanIdentity(span({ "rpc.system": "grpc", "rpc.service": "inventory.Stock", "rpc.method": "Reserve", "server.address": "stock:50051" }))).toEqual({
    logo: "Grpc",
    prefix: "Reserve",
    name: "inventory.Stock",
    detail: "stock:50051",
  });
  expect(spanIdentity(span({ "graphql.operation.type": "query", "graphql.operation.name": "GetPokemon" }))).toEqual({
    logo: "Graphql",
    prefix: "query",
    name: "GetPokemon",
    detail: "",
  });
  expect(spanIdentity(span({ "gen_ai.provider.name": "anthropic", "gen_ai.operation.name": "chat", "gen_ai.request.model": "claude-sonnet-5-5" }))).toEqual({
    logo: "Anthropic",
    prefix: "chat",
    name: "claude-sonnet-5-5",
    detail: "",
  });
  expect(spanIdentity(span({ "gen_ai.system": "aws.bedrock", "gen_ai.request.model": "m" })).logo).toBe("AwsBedrock");
  expect(spanIdentity(span({ "messaging.system": "kafka", "messaging.destination.name": "orders" })).logo).toBe("Kafka");
  expect(spanIdentity(span({ "db.system.name": "elasticsearch", "db.operation.name": "search" })).logo).toBe("Elasticsearch");
  expect(spanIdentity(span({ kind: "client", "http.request.method": "POST", "url.full": "https://api.anthropic.com/v1/messages" })).logo).toBe("Anthropic");
});

test("gives service-map nodes the logo of their system or host", () => {
  expect(mapNodeLogo("database", "orders", "microsoft.sql_server")).toBe("AzureSqlDatabase");
  expect(mapNodeLogo("database", "cache", "valkey")).toBe("Valkey");
  expect(mapNodeLogo("database", "cache", "redis")).toBe("Redis");
  expect(mapNodeLogo("queue", "orders", "rabbitmq")).toBe("Rabbitmq");
  expect(mapNodeLogo("queue", "events", "nats")).toBe("Nats");
  expect(mapNodeLogo("rpc", "inventory.Stock", "grpc")).toBe("Grpc");
  expect(mapNodeLogo("rpc", "DynamoDB", "aws-api")).toBe("AwsDynamodb");
  expect(mapNodeLogo("rpc", "Bedrock", "aws-api")).toBe("AwsBedrock");
  expect(mapNodeLogo("rpc", "Comprehend", "aws-api")).toBe("AwsComprehend");
  expect(mapNodeLogo("rpc", "Organizations", "aws-api")).toBe("Aws");
  expect(mapNodeLogo("rpc", "Bedrock Runtime", "aws.bedrock")).toBe("AwsBedrock");
  expect(mapNodeLogo("http", "api.twilio.com", null)).toBe("Twilio");
  expect(mapNodeLogo("database", "CACHE", "cloudflare-kv")).toBe("CloudflareKv");
  expect(mapNodeLogo("http", "storage.googleapis.com", null)).toBe("GcpCloudStorage");
  expect(mapNodeLogo("http", "maps.googleapis.com", null)).toBe("Google");
  expect(mapNodeLogo("http", "api.hubapi.com", null)).toBe("Hubspot");
  expect(mapNodeLogo("database", "bank", "cockroachdb")).toBe("Cockroachdb");
  expect(mapNodeLogo("queue", "orders", "pulsar")).toBe("Pulsar");
  expect(mapNodeLogo("database", "x", "oracle")).toBeNull();
});

test("names Cloudflare binding spans and the newer AWS services", () => {
  const span = (source: Record<string, unknown>) => spanIdentity({ source, $metadata: { spanName: String(source.name ?? "") } } as unknown as Parameters<typeof spanIdentity>[0]);
  expect(span({ name: "r2_get", "cloud.provider": "cloudflare", "cloudflare.r2.bucket": "avatars", "cloudflare.r2.request.key": "a.png" })).toMatchObject({
    logo: "CloudflareR2",
    prefix: "get",
    name: "avatars",
    detail: "a.png",
  });
  expect(span({ name: "queue_sendBatch", "cloud.provider": "cloudflare" })).toMatchObject({ logo: "CloudflareQueues", prefix: "sendBatch", name: "Queues" });
  expect(span({ name: "images_output", "cloud.provider": "cloudflare" }).logo).toBe("CloudflareImages");
  // A feature with no logo of its own gets an icon of what it does, not the Workers logo.
  expect(span({ name: "cache_match", "cloud.provider": "cloudflare", "cache.request.url": "https://a.dev/x" })).toMatchObject({ logo: "i-lucide-database-zap", name: "Cache API" });
  expect(span({ name: "fetch_page", "cloud.provider": "cloudflare" }).logo).toBe("CloudflareWorkers");
  expect(span({ name: "GetParameter", "rpc.system": "aws-api", "rpc.service": "SSM", "rpc.method": "GetParameter" })).toMatchObject({
    logo: "AwsSystemsManager",
    name: "Systems Manager",
  });
  expect(span({ name: "ListHostedZones", "rpc.system": "aws-api", "rpc.service": "Route 53" }).logo).toBe("AwsRoute53");
});

test("a host gets a logo only on the provider's own domain", () => {
  expect(mapNodeLogo("http", "apple.com", null)).toBe("Apple");
  expect(mapNodeLogo("http", "api.push.apple.com", null)).toBe("Apple");
  expect(mapNodeLogo("http", "pineapple.com", null)).toBeNull();
  expect(mapNodeLogo("http", "index.svc.pinecone.io", null)).toBe("Pinecone");
  expect(mapNodeLogo("http", "pinecone.io.example.com", null)).toBeNull();
  expect(mapNodeLogo("http", "us-central1-aiplatform.googleapis.com", null)).toBe("GcpVertexai");
  expect(mapNodeLogo("http", "aiplatform.googleapis.com", null)).toBe("GcpVertexai");
});
