import { expect, test } from "bun:test";
import * as fc from "fast-check";
import { convertItems, unixNano } from "./convert";
import { parseEnvelope, STORED_ITEMS } from "./envelope";

// Anyone with a DSN can post any bytes here, and an exception is a 503, which tells the SDK to send the same bytes again.

const types = fc.constantFrom(...STORED_ITEMS);
const time = fc.oneof(fc.double({ min: 0, noNaN: true }), fc.string(), fc.jsonValue());
const loose = <T>(shape: { [K in keyof T]: fc.Arbitrary<T[K]> }) => fc.record(shape, { requiredKeys: [] });
const frames = fc.array(loose({ filename: fc.jsonValue(), function: fc.jsonValue(), lineno: fc.jsonValue() }), { maxLength: 3 });
const trace = loose({ trace_id: fc.string(), span_id: fc.string(), op: fc.jsonValue(), status: fc.jsonValue(), data: fc.jsonValue() });
// The fields the converter reads, each with a plausible shape or any JSON at all.
const payload = loose({
  timestamp: time,
  start_timestamp: time,
  end_timestamp: time,
  level: fc.jsonValue(),
  platform: fc.oneof(fc.constantFrom("python", "java", "node"), fc.jsonValue()),
  message: fc.jsonValue(),
  tags: fc.jsonValue(),
  extra: fc.jsonValue(),
  user: fc.jsonValue(),
  request: fc.oneof(loose({ headers: fc.jsonValue(), url: fc.jsonValue() }), fc.jsonValue()),
  contexts: fc.oneof(loose({ trace }), fc.jsonValue()),
  exception: fc.oneof(loose({ values: fc.array(loose({ type: fc.jsonValue(), value: fc.jsonValue(), stacktrace: loose({ frames }) }), { maxLength: 3 }) }), fc.jsonValue()),
  breadcrumbs: fc.oneof(fc.array(loose({ timestamp: time, message: fc.jsonValue(), data: fc.jsonValue() }), { maxLength: 3 }), fc.jsonValue()),
  spans: fc.oneof(fc.array(loose({ span_id: fc.string(), start_timestamp: time, timestamp: time, data: fc.jsonValue() }), { maxLength: 3 }), fc.jsonValue()),
  items: fc.oneof(fc.array(loose({ timestamp: time, level: fc.jsonValue(), attributes: fc.jsonValue() }), { maxLength: 3 }), fc.jsonValue()),
});

test("no bytes make the envelope parser throw", () => {
  const header = new TextEncoder().encode("{}\n");
  fc.assert(
    fc.property(fc.uint8Array({ maxLength: 200 }), fc.boolean(), (bytes, headed) => {
      const envelope = parseEnvelope(headed ? new Uint8Array([...header, ...bytes]) : bytes);
      if (headed) expect(envelope?.header).toEqual({});
    }),
  );
});

test("every item of an envelope is read back, with or without its length", () => {
  const item = fc.record({ type: types, payload: fc.dictionary(fc.string(), fc.jsonValue()), sized: fc.boolean() });
  fc.assert(
    fc.property(fc.array(item, { maxLength: 5 }), (items) => {
      const lines = items.flatMap(({ type, payload, sized }) => {
        const body = JSON.stringify(payload);
        return [JSON.stringify(sized ? { type, length: new TextEncoder().encode(body).length } : { type }), body];
      });
      const envelope = parseEnvelope(new TextEncoder().encode(["{}", ...lines].join("\n")));
      expect(envelope?.unreadable).toBe(0);
      expect(JSON.stringify(envelope?.items)).toBe(JSON.stringify(items.map(({ type, payload }) => ({ type, payload: JSON.parse(JSON.stringify(payload)) }))));
    }),
  );
});

test("no JSON makes the converter throw", () => {
  fc.assert(
    fc.property(types, payload, (type, value) => {
      const item = { type, payload: JSON.parse(JSON.stringify(value)) };
      const { resourceLogs } = convertItems([item], "web", { count: 0 });
      if (type === "event") expect(resourceLogs).toHaveLength(1);
    }),
    {
      numRuns: 500,
      // Both of these used to throw.
      examples: [
        ["event", { breadcrumbs: [{ timestamp: 1e13 }] }],
        ["event", { level: { toString: null } }],
      ],
    },
  );
});

test("a time is a whole number of nanoseconds that fits OTLP's uint64, or nothing", () => {
  fc.assert(
    fc.property(time, (value) => {
      const nano = unixNano(value);
      if (nano !== undefined) expect(BigInt(nano)).toBeLessThan(2n ** 64n);
    }),
    { numRuns: 500 },
  );
});
