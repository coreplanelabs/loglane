import { describe, expect, mock, test } from "bun:test";
import type { QueryRequest } from "@loglane/telemetry/query";
import type { LakeExecutor, WaeExecutor } from "./clients";
import { HEATMAP_BINS, heatmapCells, heatmapRange } from "./heatmap";
import { type EngineDeps, runQuery } from "./run-query";

type Row = Record<string, unknown>;
const HOUR = 60 * 60_000;
const TO = Date.UTC(2026, 11, 2, 12, 0, 0);
const timeframe = { from: TO - HOUR, to: TO };

function deps(lakeRows: (sql: string) => Row[], waeRows: (sql: string) => Row[]) {
  const lakeSql: string[] = [];
  const waeSql: string[] = [];
  const lake: LakeExecutor = {
    execute: mock(async (query: string) => {
      lakeSql.push(query);
      const rows = lakeRows(query);
      return { result: { columns: [], rows, rowCount: rows.length, executionTimeMs: 1 } };
    }),
  };
  const wae: WaeExecutor = {
    query: mock(async (query: string) => {
      waeSql.push(query);
      return waeRows(query);
    }),
  };
  const value: EngineDeps = { lake, wae, waeDataset: "loglane_telemetry_events", newRunId: () => "run_1", now: () => 0 };
  return { deps: value, lakeSql, waeSql };
}

describe("heatmap range", () => {
  test("starts at zero, or at a negative minimum", () => {
    expect(heatmapRange(5, 105, 10)).toEqual({ lo: 0, hi: 105, width: 105 / HEATMAP_BINS, count: 10 });
    expect(heatmapRange(-10, 40, 3, 5)).toEqual({ lo: -10, hi: 40, width: 10, count: 3 });
  });

  test("a single value gets one-wide bins; nothing gets no range", () => {
    expect(heatmapRange(0, 0, 4)?.width).toBe(1);
    expect(heatmapRange(undefined, undefined, 0)).toBeNull();
  });
});

describe("heatmap cells", () => {
  test("the maximum folds into the last bin and cells merge", () => {
    const cells = heatmapCells(
      [
        { bucket: 0, bin: 50, n: 2 },
        { bucket: 0, bin: 49, n: 1 },
        { bucket: 60000, bin: 3.0, n: 1.4 },
        { bucket: 60000, bin: 4, n: 0 },
      ],
      50,
    );
    expect(cells).toEqual([
      { bucketMs: 0, bin: 49, count: 3 },
      { bucketMs: 60000, bin: 3, count: 1 },
    ]);
  });
});

describe("heatmap calculation", () => {
  const heatmapRequest = (calculations: QueryRequest["parameters"]) => ({
    workspaceId: "ws_0000000000000000000000000000000a",
    timeframe,
    view: "calculations" as const,
    parameters: calculations,
  });

  test("reads duration from Analytics Engine: range, then cells, beside the other calculations", async () => {
    const { deps: d, waeSql } = deps(
      () => [],
      (sql) => {
        if (sql.includes("min(") && sql.includes("AS lo")) return [{ lo: 2, hi: 100, n: 7 }];
        if (sql.includes("AS bin")) return [{ bucket: TO - 60_000, bin: 10, n: 7 }];
        return [{ c0: 7, n: 7, r: 7 }];
      },
    );
    const result = await runQuery(d, heatmapRequest({ calculations: [{ operator: "count" }, { operator: "heatmap", key: "$metadata.duration" }] }));
    const [count, heatmap] = result.calculations ?? [];
    expect(count?.calculation).toBe("count");
    expect(heatmap?.calculation).toBe("heatmap($metadata.duration)");
    expect(heatmap?.heatmap).toMatchObject({ min: 0, max: 100, bins: HEATMAP_BINS, count: 7, cells: [{ bucketMs: TO - 60_000, bin: 10, count: 7 }] });
    expect(heatmap?.series).toEqual([]);
    expect(waeSql.some((sql) => sql.includes("floor((double2 - 0) / 2) AS bin"))).toBe(true);
    expect(result.statistics.engine).toBe("fast-path");
  });

  test("reads an attribute from the lake", async () => {
    const { deps: d, lakeSql } = deps(
      (sql) => {
        if (sql.includes('AS "lo"')) return [{ lo: 0, hi: 50, n: 3 }];
        if (sql.includes('AS "bin"')) return [{ bucket: TO - 60_000, bin: 1, n: 3 }];
        return [];
      },
      () => [],
    );
    const result = await runQuery(d, heatmapRequest({ calculations: [{ operator: "heatmap", key: "bytes" }] }));
    expect(result.calculations?.[0]?.heatmap?.cells).toEqual([{ bucketMs: TO - 60_000, bin: 1, count: 3 }]);
    expect(lakeSql.some((sql) => sql.includes("array_has(\"numAttrNames\", 'bytes')"))).toBe(true);
    expect(result.statistics.engine).toBe("lake");
  });

  test("no values, no cells and no aggregate", async () => {
    const { deps: d } = deps(
      () => [{ lo: null, hi: null, n: 0 }],
      () => [],
    );
    const result = await runQuery(d, heatmapRequest({ calculations: [{ operator: "heatmap", key: "bytes" }] }));
    expect(result.calculations?.[0]).toMatchObject({ aggregates: [], heatmap: { count: 0, cells: [] } });
  });
});
