import { describe, expect, mock, test } from "bun:test";
import type { TelemetryEvent } from "@loglane/telemetry/query";
import type { LakeExecutor, WaeExecutor } from "./clients";
import { compareSamples, NONE, OTHER, outlierFields, runOutliers, selectionSql } from "./outliers";
import type { EngineDeps } from "./run-query";

type Row = Record<string, unknown>;
const HOUR = 60 * 60_000;
const TO = Date.UTC(2026, 11, 2, 12, 0, 0);

const event = (source: TelemetryEvent["source"], metadata: Partial<TelemetryEvent["$metadata"]> = {}): TelemetryEvent => ({
  $metadata: { id: crypto.randomUUID(), ...metadata },
  dataset: "otel",
  timestamp: TO,
  source,
});

describe("outlier fields", () => {
  test("ids and timestamps are left out", () => {
    const fields = outlierFields(event({ "http.route": "/a", "trace.id": "x", spanId: "y", startTime: 1 }, { service: "api", traceId: "t", duration: 3 }));
    expect([...fields.keys()].sort()).toEqual(["$metadata.duration", "$metadata.service", "dataset", "http.route"]);
  });
});

describe("compare samples", () => {
  test("ranks the field that tells the selection apart first", () => {
    const selection = Array.from({ length: 20 }, (_, i) => event({ region: "eu", "cache.hit": i % 2 === 0 }, { service: "api" }));
    const baseline = Array.from({ length: 20 }, (_, i) => event({ region: i < 18 ? "us" : "eu", "cache.hit": i % 2 === 0 }, { service: "api" }));
    const [first, ...rest] = compareSamples(selection, baseline);
    expect(first?.key).toBe("region");
    expect(first?.score).toBeCloseTo(0.9);
    expect(first?.values[0]).toEqual({ value: "eu", selection: 20, baseline: 2, selectionShare: 1, baselineShare: 0.1 });
    // Fields spread the same way score nothing and are dropped.
    expect(rest.map((dimension) => dimension.key)).not.toContain("cache.hit");
    expect(rest.map((dimension) => dimension.key)).not.toContain("$metadata.service");
  });

  test("a field only the selection has scores through (none)", () => {
    const selection = [event({ "feature.flag": "beta" }), event({ "feature.flag": "beta" })];
    const baseline = [event({}), event({}), event({}), event({ "feature.flag": "beta" })];
    const [dimension] = compareSamples(selection, baseline);
    expect(dimension?.key).toBe("feature.flag");
    expect(dimension?.score).toBeCloseTo(0.75);
    expect(dimension?.values.find((value) => value.value === NONE)?.baselineShare).toBe(0.75);
  });

  test("many numbers are binned into ranges, in order", () => {
    const selection = Array.from({ length: 30 }, (_, i) => event({ bytes: 900 + i }));
    const baseline = Array.from({ length: 30 }, (_, i) => event({ bytes: i * 10 }));
    const [dimension] = compareSamples(selection, baseline);
    expect(dimension?.binned).toBe(true);
    expect(dimension?.score).toBe(1);
    expect(dimension?.values[0]?.value).toBe("0 – 92.9");
  });

  test("near-unique text is skipped; a long tail lumps into (other)", () => {
    const selection = Array.from({ length: 30 }, (_, i) => event({ message: `request ${i}`, route: `/r${i % 12}` }));
    const baseline = Array.from({ length: 30 }, (_, i) => event({ message: `other ${i}`, route: `/r${i % 12}` }));
    const dimensions = compareSamples(selection, baseline);
    expect(dimensions.map((dimension) => dimension.key)).not.toContain("message");
    const skewed = Array.from({ length: 12 }, (_, i) => event({ route: `/r${i % 3}` }));
    const route = compareSamples(selection.slice(0, 24), skewed).find((dimension) => dimension.key === "route");
    expect(route?.values.some((value) => value.value === OTHER)).toBe(true);
  });

  test("the selected key is not compared with itself or its copies", () => {
    const dimensions = compareSamples([event({ durationMs: 900 }, { duration: 900 })], [event({ durationMs: 3 }, { duration: 3 })], "$metadata.duration");
    expect(dimensions.map((dimension) => dimension.key)).toEqual([]);
  });

  test("fields that split the events alike show once, the fixed field first", () => {
    const dimensions = compareSamples([event({ name: "POST" }, { spanName: "POST" })], [event({ name: "GET" }, { spanName: "GET" })]);
    expect(dimensions.map((dimension) => dimension.key)).toEqual(["$metadata.spanName"]);
  });
});

describe("run outliers", () => {
  test("counts both sides and samples inside and outside the box", async () => {
    const lakeSql: string[] = [];
    const lake: LakeExecutor = {
      execute: mock(async (query: string) => {
        lakeSql.push(query);
        let rows: Row[] = [];
        if (query.includes('AS "s"')) rows = [{ n: 100, s: 10 }];
        else if (query.includes("NOT COALESCE")) rows = [{ tsMs: TO - 5000, dataset: "otel", service: "api", attrNames: ["region"], attrValues: ["us"] }];
        else rows = [{ tsMs: TO - 1000, dataset: "otel", service: "api", attrNames: ["region"], attrValues: ["eu"] }];
        return { result: { columns: [], rows, rowCount: rows.length, executionTimeMs: 1 } };
      }),
    };
    const wae: WaeExecutor = { query: mock(async () => []) };
    const deps: EngineDeps = { lake, wae, waeDataset: "x", now: () => 0 };
    const result = await runOutliers(deps, {
      workspaceId: "ws_0000000000000000000000000000000a",
      timeframe: { from: TO - HOUR, to: TO },
      selection: { from: TO - 60_000, to: TO, key: "$metadata.duration", min: 500, max: 1000 },
    });
    expect(result.selection).toEqual({ count: 10, sampled: 1 });
    expect(result.baseline).toEqual({ count: 90, sampled: 1 });
    expect(result.dimensions[0]).toMatchObject({ key: "region", score: 1 });
    expect(lakeSql.some((sql) => sql.includes('"durationMs" >= 500') && sql.includes('"durationMs" <= 1000') && sql.includes("ORDER BY md5("))).toBe(true);
  });

  test("refuses an empty time span", () => {
    expect(() => selectionSql({ from: TO, to: TO })).toThrow("An outlier selection needs a time span");
  });
});
