import { expect, test } from "bun:test";
import { route } from "./index";

const req = (url: string, headers: Record<string, string> = {}) => new Request(url, { method: "POST", headers });

test("the subdomain picks the receptor on a custom domain", () => {
  expect(route(req("https://events.logs.example.com/v1/app"))?.receptor).toBe("http");
  expect(route(req("https://otel.logs.example.com/v1/traces"))?.receptor).toBe("otel-http");
  expect(route(req("https://otel-grpc.logs.example.com/opentelemetry.proto.collector.trace.v1.TraceService/Export"))?.receptor).toBe("otel-grpc");
});

test("a path prefix picks the receptor elsewhere and is stripped", () => {
  const events = route(req("http://localhost:8788/events/v1/app/web"));
  expect(events?.receptor).toBe("http");
  expect(new URL(events?.request.url ?? "").pathname).toBe("/v1/app/web");
  const otel = route(req("https://loglane-ingest.me.workers.dev/otel/v1/logs"));
  expect(otel?.receptor).toBe("otel-http");
  expect(new URL(otel?.request.url ?? "").pathname).toBe("/v1/logs");
});

test("a gRPC content type routes to the gRPC receptor anywhere", () => {
  expect(route(req("http://localhost:8788/opentelemetry.proto.collector.logs.v1.LogsService/Export", { "content-type": "application/grpc" }))?.receptor).toBe("otel-grpc");
});

test("anything else is not routed", () => {
  expect(route(req("https://loglane-ingest.me.workers.dev/v1/app"))).toBeNull();
});
