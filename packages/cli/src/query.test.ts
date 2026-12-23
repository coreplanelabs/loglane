import { expect, test } from "bun:test";
import { explorerQueryFromFlags, parseCalculation, parseFilter, requestFromExplorer, requestFromJson } from "./query";
import { parseDuration, parseTime, rangeFromFlags } from "./time";

const NOW = 1_765_000_000_000;

test("filters read symbols and words, and infer types", () => {
  expect(parseFilter("$metadata.service = api")).toEqual({ key: "$metadata.service", type: "string", operation: "eq", value: "api" });
  expect(parseFilter("$metadata.statusCode >= 500")).toEqual({ key: "$metadata.statusCode", type: "number", operation: "gte", value: "500" });
  expect(parseFilter("$metadata.statusCode = 404").type).toBe("number");
  expect(parseFilter("level in error,warn")).toEqual({ key: "level", type: "string", operation: "in", value: "error,warn" });
  expect(parseFilter("message ~ 'timed out'")).toEqual({ key: "message", type: "string", operation: "includes", value: "timed out" });
  expect(parseFilter("user.id exists")).toEqual({ key: "user.id", type: "string", operation: "exists" });
  expect(parseFilter("cached = true").type).toBe("boolean");
  expect(parseFilter("http.status:number neq 200")).toEqual({ key: "http.status", type: "number", operation: "neq", value: "200" });
  expect(() => parseFilter("nonsense")).toThrow("Invalid filter");
  expect(() => parseFilter("a =")).toThrow("needs a value");
  expect(() => parseFilter("$metadata.duration > 500ms")).toThrow("compares with a number");
  expect(() => parseFilter("http.status:number = abc")).toThrow("compares with a number");
});

test("calculations read operator(key) as alias", () => {
  expect(parseCalculation("count")).toEqual({ operator: "count" });
  expect(parseCalculation("p95($metadata.duration)")).toEqual({ operator: "p95", key: "$metadata.duration", keyType: "number" });
  expect(parseCalculation("uniq(user.id) as users")).toEqual({ operator: "uniq", key: "user.id", keyType: "string", alias: "users" });
  expect(() => parseCalculation("avg")).toThrow("needs a field");
  expect(() => parseCalculation("p42(x)")).toThrow("Invalid calculation");
});

test("flags become the explorer's request: calculations, groups, order and window", () => {
  const { query, view } = explorerQueryFromFlags({ calcs: ["count", "p95($metadata.duration)"], groupBys: ["$metadata.service"], service: "api", last: "24h", limit: 10 }, NOW);
  expect(view).toBe("calculations");
  const request = requestFromExplorer(query, NOW, { view });
  expect(request.timeframe).toEqual({ from: NOW - 86_400_000, to: NOW });
  expect(request.view).toBe("calculations");
  expect(request.parameters).toMatchObject({
    calculations: [{ operator: "count" }, { operator: "p95", key: "$metadata.duration", keyType: "number" }],
    groupBys: [{ type: "string", value: "$metadata.service" }],
    filters: [{ key: "$metadata.service", type: "string", operation: "eq", value: "api" }],
    orderBy: { value: "count", order: "desc" },
    limit: 10,
  });
});

test("events take a row limit and a search; patterns ride on the events query", () => {
  const { query, view } = explorerQueryFromFlags({ search: "boom", regex: true, level: "error,warn" }, NOW);
  const request = requestFromExplorer(query, NOW, { view, limit: 500 });
  expect(request.view).toBe("events");
  expect(request.limit).toBe(500);
  expect(request.parameters?.needle).toEqual({ value: "boom", isRegex: true });
  expect(request.parameters?.filters).toEqual([{ key: "$metadata.level", type: "string", operation: "in", value: "error,warn" }]);
  const patterns = explorerQueryFromFlags({ view: "patterns" }, NOW);
  expect(requestFromExplorer(patterns.query, NOW, { view: patterns.view }).view).toBe("patterns");
});

test("a JSON file is a raw request (with timeframe) or an explorer query", () => {
  const raw = requestFromJson({ view: "traces", timeframe: { from: 1, to: 2 }, parameters: {} }, {}, NOW);
  expect(raw.timeframe).toEqual({ from: 1, to: 2 });
  const overridden = requestFromJson({ view: "traces", timeframe: { from: 1, to: 2 } }, { last: "1h" }, NOW);
  expect(overridden.timeframe).toEqual({ from: NOW - 3_600_000, to: NOW });
  const saved = requestFromJson({ view: "calculations", range: { kind: "relative", ms: 900_000 }, calculations: [{ operator: "count" }], datasets: ["web"] }, {}, NOW);
  expect(saved.timeframe).toEqual({ from: NOW - 900_000, to: NOW });
  expect(saved.parameters?.datasets).toEqual(["web"]);
});

test("durations and times", () => {
  expect(parseDuration("90s")).toBe(90_000);
  expect(parseDuration("1.5h")).toBe(5_400_000);
  expect(() => parseDuration("soon")).toThrow();
  expect(parseTime("2h", NOW)).toBe(NOW - 7_200_000);
  expect(parseTime("2h ago", NOW)).toBe(NOW - 7_200_000);
  expect(parseTime("1765000000", NOW)).toBe(1_765_000_000_000);
  expect(parseTime("2026-12-01T10:00:00Z", NOW)).toBe(Date.parse("2026-12-01T10:00:00Z"));
  expect(rangeFromFlags({ from: "3h", to: "1h" }, NOW)).toEqual({ kind: "absolute", from: NOW - 10_800_000, to: NOW - 3_600_000 });
  expect(() => rangeFromFlags({ last: "1h", from: "2h" }, NOW)).toThrow("either");
});
