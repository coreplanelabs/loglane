import { describe, expect, test } from "bun:test";
import { opentelemetry } from "@loglane/otel";
import { gzipSync, zlibSync } from "fflate";
import { readBody } from "./body";
import { parseBody } from "./http";
import { otlpSuccess, REJECTED_REASON } from "./otel-http/response";

const text = new TextEncoder().encode('[{"message":"hello"}]');
const post = (body: Uint8Array, encoding?: string) =>
  new Request("https://events.logs.example.com/v1/app", { method: "POST", body: body as Uint8Array<ArrayBuffer>, headers: encoding ? { "content-encoding": encoding } : {} });

describe("request bodies", () => {
  test("gzip and deflate bodies are decompressed, and a plain one is read as it is", async () => {
    for (const request of [post(gzipSync(text), "gzip"), post(gzipSync(text), "GZIP"), post(zlibSync(text), "deflate"), post(text), post(text, "identity")]) {
      expect((await parseBody(request)).events as unknown).toEqual([{ message: "hello" }]);
    }
  });

  test("a corrupt body is a 400 and an unknown encoding a 415, never an accepted event", async () => {
    expect((await readBody(post(text, "gzip"))).err?.status).toBe(400);
    expect((await parseBody(post(text, "zstd"))).err?.status).toBe(415);
  });
});

describe("OTLP partial success", () => {
  const traces = opentelemetry.proto.collector.trace.v1.ExportTraceServiceResponse;

  test("an export stored whole answers an empty message", async () => {
    expect(await otlpSuccess("json", "traces").text()).toBe("{}");
    expect((await otlpSuccess("protobuf", "traces").arrayBuffer()).byteLength).toBe(0);
  });

  test("what was left out is reported in both encodings, by the signal's own field", async () => {
    expect(await otlpSuccess("json", "metrics", 3).json()).toEqual({ partialSuccess: { rejectedDataPoints: "3", errorMessage: REJECTED_REASON } });
    const decoded = traces.decode(new Uint8Array(await otlpSuccess("protobuf", "traces", 300).arrayBuffer()));
    expect(Number(decoded.partialSuccess?.rejectedSpans)).toBe(300);
    expect(decoded.partialSuccess?.errorMessage).toBe(REJECTED_REASON);
  });
});
