import { expect, test } from "bun:test";
import { type FlatSourceMap, MAX_SOURCE_MAP_BYTES, type SourceMap, sourceMapKey } from "@loglane/core/source-maps";
import type { Json } from "./envelope";
import { findOriginals, resolveFrames } from "./source-maps";
import { stacktraceOf } from "./stack";

type Segment = [column: number] | [column: number, source: number, line: number, originalColumn: number, name?: number];

const DIGITS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
function vlq(value: number): string {
  let rest = value < 0 ? -value * 2 + 1 : value * 2;
  let out = "";
  do {
    const digit = rest % 32;
    rest = Math.floor(rest / 32);
    out += DIGITS[rest ? digit + 32 : digit];
  } while (rest);
  return out;
}

function encode(lines: Segment[][]): string {
  const last = [0, 0, 0, 0, 0];
  return lines
    .map((segments) => {
      last[0] = 0;
      return segments
        .map((segment) =>
          segment
            .map((value, field) => {
              const delta = (value as number) - (last[field] as number);
              last[field] = value as number;
              return vlq(delta);
            })
            .join(""),
        )
        .join(",");
    })
    .join(";");
}

const ID = "7d0f3c1e-52c4-4d0e-9a51-0c6f2f3b8a11";
const FILE = "https://shop.example.com/assets/index-BK3f9a1c.js";
// Line 1 is the ID's snippet. On line 2: main calls submitOrder at column 100, which calls chargeCard at 5000, which fails at 90000.
const map: FlatSourceMap = {
  version: 3,
  sources: ["webpack://shop/./src/main.ts", "../../src/cart.ts", "../node_modules/lib/index.js"],
  names: ["submitOrder", "chargeCard", "apply"],
  mappings: encode([
    [],
    [[0, 0, 0, 0], [100, 0, 11, 4, 0], [120, 0, 12, 0], [4990, 1, 20, 2], [5000, 1, 20, 9, 1], [5010], [60000, 2, 3, 1, 2], [90000, 1, 4, 16], [90100, 1, 5, 0]],
  ]),
};

const at = (column: number, line = 1) => ({ line, column });

test("a position belongs to the segment that starts at or before it", () => {
  expect(findOriginals(map, [at(90050), at(100), at(110), at(5005), at(5010), at(1_000_000), at(3, 0), at(0, 9)])).toEqual([
    { source: "src/cart.ts", line: 4, column: 16, name: undefined },
    { source: "src/main.ts", line: 11, column: 4, name: "submitOrder" },
    { source: "src/main.ts", line: 11, column: 4, name: undefined },
    { source: "src/cart.ts", line: 20, column: 9, name: undefined },
    null,
    { source: "src/cart.ts", line: 5, column: 0, name: undefined },
    null,
    null,
  ]);
});

test("each section of a map starts at its offset", () => {
  const section = (source: string): FlatSourceMap => ({ version: 3, sources: [source], names: [], mappings: encode([[[0, 0, 0, 0]], [[0, 0, 7, 0]]]) });
  const sections: SourceMap = {
    version: 3,
    sections: [
      { offset: { line: 1, column: 0 }, map: section("a.ts") },
      { offset: { line: 1, column: 50 }, map: section("b.ts") },
    ],
  };
  const found = findOriginals(sections, [at(49), at(50), at(3, 2), at(0, 0)]);
  expect(found.map((original) => original && [original.source, original.line])).toEqual([["a.ts", 0], ["b.ts", 0], ["b.ts", 7], null]);
});

test("a sourceRoot goes before a relative source, and a broken map is an error", () => {
  const rooted = { ...map, sourceRoot: "app/", sources: ["main.ts", "/abs/cart.ts", null] };
  expect(findOriginals(rooted, [at(0), at(5000), at(60000)]).map((original) => original?.source)).toEqual(["app/main.ts", "/abs/cart.ts", undefined]);
  expect(() => findOriginals({ ...map, mappings: "A!" }, [at(0, 0)])).toThrow("malformed");
});

let workspaces = 0;
function bucketWith(stored: Record<string, unknown>) {
  const workspaceId = `ws_${++workspaces}`;
  const reads: string[] = [];
  const get = async (key: string) => {
    reads.push(key);
    const id = Object.keys(stored).find((debugId) => key === sourceMapKey(workspaceId, debugId));
    if (!id) return null;
    const value = stored[id] as { size?: number };
    return { size: value.size ?? 100, body: { cancel: async () => {} }, json: async () => value };
  };
  return { workspaceId, reads, bucket: { get } as unknown as R2Bucket };
}

const frame = (name: string, colno: number, file = FILE) => ({ filename: file, function: name, lineno: 2, colno, in_app: true });
const eventWith = (frames: Json[], debugId = ID): Json => ({
  platform: "javascript",
  exception: { values: [{ type: "TypeError", value: "no card", stacktrace: { frames } }] },
  debug_meta: { images: [{ type: "sourcemap", code_file: FILE, debug_id: debugId }] },
});
const minified = () => eventWith([frame("HTMLButtonElement.<anonymous>", 101), frame("t", 5001), frame("n", 90001)]);

test("a minified stack becomes the original one, and a function is named where it was called", async () => {
  const { bucket, workspaceId, reads } = bucketWith({ [ID]: map });
  const event = minified();
  await resolveFrames(bucket, workspaceId, [{ type: "event", payload: event }]);
  expect(stacktraceOf(event)).toBe("TypeError: no card\n    at chargeCard (src/cart.ts:5:17)\n    at submitOrder (src/cart.ts:21:10)\n    at src/main.ts:12:5");
  // The same error again is not looked up again.
  await resolveFrames(bucket, workspaceId, [{ type: "event", payload: minified() }]);
  expect(reads).toHaveLength(1);
});

test("a name the bundler kept stays, and a call through apply names nothing", async () => {
  const { bucket, workspaceId } = bucketWith({ [ID]: map });
  const event = eventWith([frame("a", 60001), frame("r.onclick", 90001), frame("Array.map", 1, "<anonymous>"), frame("e", 90001)]);
  await resolveFrames(bucket, workspaceId, [{ type: "event", payload: event }]);
  expect(stacktraceOf(event)?.split("\n").slice(1)).toEqual([
    "    at src/cart.ts:5:17",
    "    at Array.map (<anonymous>:2:1)",
    "    at onclick (src/cart.ts:5:17)",
    "    at node_modules/lib/index.js:4:2",
  ]);
});

test("without a usable map the stack stays as it came", async () => {
  const before = stacktraceOf(minified());
  const other = "00000000-52c4-4d0e-9a51-0c6f2f3b8a11";
  for (const stored of [{}, { [other]: map }, { [ID]: { version: 3 } }, { [ID]: { ...map, mappings: "!" } }, { [ID]: { ...map, size: MAX_SOURCE_MAP_BYTES + 1 } }]) {
    const { bucket, workspaceId } = bucketWith(stored);
    const event = minified();
    await resolveFrames(bucket, workspaceId, [{ type: "event", payload: event }]);
    expect(stacktraceOf(event)).toBe(before);
  }
  const event = minified();
  await resolveFrames(undefined, "ws_1", [{ type: "event", payload: event }]);
  expect(stacktraceOf(event)).toBe(before);
});

test("an event cannot ask for anything but a debug ID, and reads at most 10 maps", async () => {
  const { bucket, workspaceId, reads } = bucketWith({});
  await resolveFrames(bucket, workspaceId, [{ type: "event", payload: eventWith([frame("t", 1)], "../../snapshots/ws_2/x") }]);
  for (const debug_meta of [null, { images: null }, { images: [null, "x", { type: "sourcemap" }] }])
    await resolveFrames(bucket, workspaceId, [{ type: "event", payload: { ...minified(), debug_meta } }]);
  expect(reads).toEqual([]);
  const items = Array.from({ length: 30 }, (_, i) => ({
    type: "event" as const,
    payload: eventWith([frame("t", 1)], `${String(i).padStart(8, "0")}-52c4-4d0e-9a51-0c6f2f3b8a11`),
  }));
  await resolveFrames(bucket, workspaceId, items);
  expect(reads).toHaveLength(10);
});
