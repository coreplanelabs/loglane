import { expect, mock, test } from "bun:test";
import * as hegel from "@hegeldev/hegel";
import * as gs from "@hegeldev/hegel/generators";
import Long from "long";
import { opentelemetry } from "../generated/compiled";

mock.module("@loglane/core/logger", () => ({ error: mock(), info: mock(), warn: mock() }));
const { getEventsFromPayload } = await import("./index");
const { anyValueToPlain, unixNanoToBigInt } = await import("./shared");
const { TracesData } = opentelemetry.proto.trace.v1;

const dataset = { slug: "otel" };
const MAX_UINT64 = 2n ** 64n - 1n;
const bytesOf = (length: number) => gs.binary({ minSize: length, maxSize: length });

test("a uint64 timestamp reads the same from a string, a Long and a Long's JSON shape", () =>
  hegel.test((tc) => {
    const nanos = tc.draw(gs.bigIntegers({ minValue: 0n, maxValue: MAX_UINT64 }));
    const long = Long.fromString(nanos.toString(), true);
    expect(unixNanoToBigInt(nanos.toString())).toBe(nanos);
    expect(unixNanoToBigInt(long)).toBe(nanos);
    expect(unixNanoToBigInt({ low: long.low, high: long.high })).toBe(nanos);
  }));

test("a string attribute keeps its text", () =>
  hegel.test((tc) => {
    const stringValue = tc.draw(gs.text());
    expect(anyValueToPlain({ stringValue })).toBe(stringValue);
    expect(anyValueToPlain({ arrayValue: { values: [{ stringValue }, {}] } })).toEqual([stringValue]);
  }));

test("a span reads the same from protobuf and from JSON", () =>
  hegel.testAsync(async (tc) => {
    const traceId = tc.draw(bytesOf(16), "traceId");
    const spanId = tc.draw(bytesOf(8), "spanId");
    const start = tc.draw(gs.bigIntegers({ minValue: 1_700_000_000_000_000_000n, maxValue: 1_900_000_000_000_000_000n }), "start");
    const end = start + BigInt(tc.draw(gs.integers({ minValue: 0, maxValue: 3_600_000_000_000 }), "duration"));
    const name = tc.draw(gs.text({ minSize: 1, maxSize: 50 }), "name");
    const payload = (ids: { traceId: string | Uint8Array; spanId: string | Uint8Array }, time: (nanos: bigint) => string | Long) => ({
      resourceSpans: [
        {
          resource: { attributes: [{ key: "service.name", value: { stringValue: "checkout" } }] },
          scopeSpans: [{ spans: [{ ...ids, name, startTimeUnixNano: time(start), endTimeUnixNano: time(end) }] }],
        },
      ],
    });
    const protobuf = TracesData.encode(payload({ traceId, spanId }, (nanos) => Long.fromString(nanos.toString(), true)) as never).finish();
    const hex = { traceId: Buffer.from(traceId).toString("hex"), spanId: Buffer.from(spanId).toString("hex") };
    const json = new TextEncoder().encode(JSON.stringify(payload(hex, String)));

    const fields = ({ _traceId, _spanId, _spanName, _service, _startTimeMs, _durationMs }: Record<string, unknown>) => ({
      _traceId,
      _spanId,
      _spanName,
      _service,
      _startTimeMs,
      _durationMs,
    });
    const [fromProtobuf] = await getEventsFromPayload(dataset, "application/x-protobuf", protobuf, "traces");
    const [fromJson] = await getEventsFromPayload(dataset, "application/json", json, "traces");
    expect(fields({ ...fromProtobuf })).toEqual(fields({ ...fromJson }));
    expect(fromJson).toMatchObject({ _traceId: hex.traceId, _spanId: hex.spanId, _startTimeMs: Number(start / 1_000_000n) });
  }));
