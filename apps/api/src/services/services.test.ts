import { describe, expect, mock, test } from "bun:test";
import { FAST_PATH_COLUMNS_SINCE_MS } from "@loglane/receptors/processor/fast-path";
import type { LakeExecutor, WaeExecutor } from "../engine/clients";
import type { EngineDeps } from "../engine/run-query";
import { computeServiceMap } from "./map";
import { listServices, serviceBreakdown } from "./services";
import { minuteWindow, parseWindow } from "./window";

const WS = "ws_0000000000000000000000000000000a";

type Row = Record<string, unknown>;
const TO = Date.UTC(2026, 11, 2, 12, 0, 0);
const timeframe = { from: TO - 60 * 60_000, to: TO };

function deps(rows: (sql: string) => Row[]) {
  const sql: string[] = [];
  const lake: LakeExecutor = {
    execute: mock(async (query: string) => {
      sql.push(query);
      const result = rows(query);
      return { result: { columns: [], rows: result, rowCount: result.length, executionTimeMs: 1 } };
    }),
  };
  const wae: WaeExecutor = { query: mock(async () => []) };
  return { deps: { lake, wae, waeDataset: "events" } as EngineDeps, sql };
}

describe("listServices", () => {
  test("reads every service in two lake queries and prefers entry spans", async () => {
    const bucket = TO - 60_000;
    const { deps: d, sql } = deps((query) => {
      if (query.includes(`AS "bucket"`)) return [{ bucket, service: "api", n: 9, errors: 3, p90: 40, en: 3, eerrors: 1, ep90: 20 }];
      return [
        { service: "api", n: 90, errors: 9, p50: 5, p95: 40, p99: 80, avg: 9, en: 60, eerrors: 3, ep50: 4, ep95: 20, ep99: 30, eavg: 6, lastMs: TO - 1 },
        { service: "worker", n: 12, errors: 0, p50: 1, p95: 2, p99: 3, avg: 1, en: 0, eerrors: 0, ep50: null, ep95: null, ep99: null, eavg: null, lastMs: TO - 5 },
      ];
    });
    const result = await listServices(d, WS, timeframe);
    expect(sql).toHaveLength(2);
    expect(sql[0]).toContain(`GROUP BY "service"`);
    expect(sql[0]).toContain(`"type" = 'span'`);
    const [api, worker] = result.services;
    expect(api).toMatchObject({ service: "api", basis: "entry", requests: 60, errors: 3, errorRate: 0.05, perMinute: 1, p95: 20 });
    expect(api?.series.at(-1)).toEqual({ time: bucket, requests: 3, errors: 1, p90: 20 });
    expect(api?.series[0]).toMatchObject({ requests: 0, p90: null });
    expect(worker).toMatchObject({ basis: "all", requests: 12, p95: 2 });
  });

  test("one service narrows both queries", async () => {
    const { deps: d, sql } = deps(() => []);
    await listServices(d, WS, timeframe, { service: "it's" });
    expect(sql.every((query) => query.includes(`"service" = 'it''s'`))).toBe(true);
  });
});

test("a breakdown groups by the derived keys an Explore link uses", async () => {
  const { deps: d, sql } = deps(() => [{ method: "GET", route: "/orders/:id", n: 120, errors: 6, p50: 1, p95: 2, p99: 3, avg: 1.2 }]);
  const result = await serviceBreakdown(d, WS, timeframe, "api", "endpoints");
  // Grouped by the expressions: "method" is also a column of the table, which GROUP BY "method" would pick.
  expect(sql[0]).not.toContain(`GROUP BY "method"`);
  expect(sql[0]).toMatch(/GROUP BY \S/);
  expect(result.groupKeys.map((group) => group.key)).toEqual(["$span.method", "$span.route"]);
  expect(result.rows[0]).toMatchObject({ groups: { method: "GET", route: "/orders/:id" }, requests: 120, errorRate: 0.05, perMinute: 2 });
});

test("the map reads a capped span sample and joins it in the worker", async () => {
  const { deps: d } = deps((query) => {
    if (!query.includes(`"kindAttr"`)) return [];
    return [
      { traceId: "t", spanId: "b", parentSpanId: "a", service: "api", kind: "server", err: 0, tsMs: TO - 1000 },
      { traceId: "t", spanId: "a", service: "web", kind: "client", err: 0, tsMs: TO - 30_000 },
    ];
  });
  const map = await computeServiceMap(d, WS, timeframe, { limit: 2 });
  // The cap is at least 100 spans.
  expect(map.sample).toMatchObject({ spans: 2, limit: 100, truncated: false, from: timeframe.from });
  expect(map.edges[0]).toMatchObject({ source: "service:web", target: "service:api", callCount: 1 });
});

describe("windows", () => {
  test("last, or from and to, else the last hour", () => {
    expect(parseWindow({ last: "900000" }, TO)).toEqual({ from: TO - 900_000, to: TO });
    expect(parseWindow({ from: "1", to: "2" }, TO)).toEqual({ from: 1, to: 2 });
    expect(parseWindow({}, TO)).toEqual({ from: TO - 3_600_000, to: TO });
    expect(() => parseWindow({ from: "1" }, TO)).toThrow();
  });

  test("the cache window rounds both ends down to the minute", () => {
    expect(minuteWindow({ from: 61_500, to: 179_999 })).toEqual({ from: 60_000, to: 120_000 });
    expect(minuteWindow({ from: 61_500, to: 62_000 })).toEqual({ from: 60_000, to: 120_000 });
  });
});

describe("on Analytics Engine", () => {
  const recentTo = FAST_PATH_COLUMNS_SINCE_MS + 2 * 60 * 60_000;
  const recent = { from: recentTo - 60 * 60_000, to: recentTo };

  function waeDeps(rows: (sql: string) => Row[], extra: Partial<EngineDeps> = {}) {
    const sql: string[] = [];
    const lake: LakeExecutor = { execute: mock(async () => ({ result: { columns: [], rows: [], rowCount: 0, executionTimeMs: 1 } })) };
    const wae: WaeExecutor = {
      query: mock(async (query: string) => {
        sql.push(query);
        return rows(query);
      }),
    };
    return { deps: { lake, wae, waeDataset: "events", now: () => recentTo, ...extra } as EngineDeps, sql, lake };
  }

  test("a window it fully holds reads the services from it, in the lake rows' terms", async () => {
    const bucket = recentTo - 60_000;
    const {
      deps: d,
      sql,
      lake,
    } = waeDeps((query) => {
      if (query.includes("AS bucket")) return [{ bucket, service: "api", n: 9.4, errors: 3, p90: 40, dn: 9, en: 3.2, eerrors: 1, ep90: 20, edn: 3 }];
      return [
        {
          service: "api",
          n: 90.2,
          errors: 9,
          p50: 5,
          p90: 30,
          p95: 40,
          p99: 80,
          avg: 9,
          dn: 90,
          en: 60.4,
          eerrors: 3,
          ep50: 4,
          ep90: 15,
          ep95: 20,
          ep99: 30,
          eavg: 6,
          edn: 60,
          lastMs: recentTo - 1,
        },
        {
          service: "worker",
          n: 12,
          errors: 0,
          p50: -1,
          p90: -1,
          p95: -1,
          p99: -1,
          avg: null,
          dn: 0,
          en: 0,
          eerrors: 0,
          ep50: -1,
          ep90: -1,
          ep95: -1,
          ep99: -1,
          eavg: null,
          edn: 0,
          lastMs: recentTo - 5,
        },
      ];
    });
    const result = await listServices(d, WS, recent);
    expect(lake.execute).not.toHaveBeenCalled();
    expect(sql).toHaveLength(2);
    expect(sql[0]).toContain("blob2 = 'span'");
    expect(sql[0]).toContain("blob6 IN ('server', 'consumer')");
    const [api, worker] = result.services;
    expect(api).toMatchObject({ service: "api", basis: "entry", requests: 60, errors: 3, p90: 15 });
    expect(api?.series.at(-1)).toEqual({ time: bucket, requests: 3, errors: 1, p90: 20 });
    // No point had a duration: the statistics are missing, not -1.
    expect(worker).toMatchObject({ basis: "all", requests: 12, p90: null, avg: null });
  });

  test("a breakdown groups by the columns ingest derives", async () => {
    const { deps: d, sql } = waeDeps(() => [{ method: "GET", route: "/orders/:id", n: 120, errors: 6, p50: 1, p90: 2, p95: 2, p99: 3, avg: 1.2, dn: 120 }]);
    const result = await serviceBreakdown(d, WS, recent, "api", "endpoints");
    expect(sql[0]).toContain("GROUP BY blob20, blob17");
    expect(result.rows[0]).toMatchObject({ groups: { method: "GET", route: "/orders/:id" }, requests: 120, p90: 2 });
  });

  test("a window from before the derived columns, or past three months, reads the lake", async () => {
    const early = waeDeps(() => []);
    await listServices(early.deps, WS, { from: FAST_PATH_COLUMNS_SINCE_MS - 60_000, to: recentTo });
    expect(early.sql).toHaveLength(0);
    const later = recentTo + 200 * 86_400_000;
    const old = waeDeps(() => [], { now: () => later });
    const window = { from: later - 100 * 86_400_000, to: later - 75 * 86_400_000 };
    await serviceBreakdown(old.deps, WS, window, "api", "operations");
    expect(old.sql).toHaveLength(0);
    // Unless retention keeps less than Analytics Engine does.
    const kept = waeDeps(() => [], { now: () => later, waeEarliestMs: later - 80 * 86_400_000 });
    await serviceBreakdown(kept.deps, WS, window, "api", "operations");
    expect(kept.sql).toHaveLength(1);
    expect(kept.sql[0]).toContain(`double1 >= ${later - 80 * 86_400_000}`);
  });
});
