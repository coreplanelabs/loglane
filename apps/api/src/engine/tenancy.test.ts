import { describe, expect, test } from "bun:test";
import type { Calculation, View } from "@loglane/telemetry/query";
import { computeServiceMap } from "../services/map";
import { listMetrics, metricSeries } from "../services/metrics";
import { listServices, serviceBreakdown } from "../services/services";
import type { LakeExecutor, WaeExecutor } from "./clients";
import { runOutliers } from "./outliers";
import { runPatternTokens } from "./pattern-tokens";
import { runKeys, runValues } from "./run-keys";
import { type EngineDeps, runQuery } from "./run-query";
import { assertWorkspaceId, workspaceClause } from "./sql";

// Tenancy: every query the engine builds, on the lake and on Analytics Engine, reads one workspace,
// and says so in the first clause of every WHERE. A request without a valid workspace id runs nothing.

type Row = Record<string, unknown>;

const WS = "ws_0000000000000000000000000000000a";
const HOUR = 60 * 60_000;
// After FAST_PATH_COLUMNS_SINCE_MS, so recent windows can read Analytics Engine, and inside its three months.
const NOW = Date.UTC(2026, 11, 9, 12, 0, 0);
const recent = { from: NOW - HOUR, to: NOW };
// Older than Analytics Engine keeps: the lake answers everything.
const old = { from: NOW - 120 * 24 * HOUR, to: NOW - 119 * 24 * HOUR };

// Rows shaped enough that each view runs its follow-up queries (trace summaries, invocation events,
// pattern series, series of grouped calculations, heatmap cells).
function rowsFor(sql: string): Row[] {
  if (sql.includes(`"traceId", MAX(`)) return [{ traceId: "t1", lastMs: NOW - 1000 }];
  if (sql.includes(`"requestId", MAX(`)) return [{ requestId: "r1", lastMs: NOW - 1000 }];
  if (sql.includes(`AS "pattern"`) && !sql.includes(`AS "bucket"`)) return [{ pattern: "user <n> missing", field: "messageTemplate", service: "api", n: 3 }];
  if (sql.includes(`AS "lo"`) || sql.includes("AS lo")) return [{ lo: 1, hi: 100, n: 5 }];
  if (sql.includes(`AS "g0"`) || sql.includes("AS g0")) return [{ g0: "api", c0: 5, n: 5, r: 5 }];
  return [{ c0: 5, n: 5, r: 5 }];
}

function recorder(waeEarliestMs?: number) {
  const sql: string[] = [];
  const lake: LakeExecutor = {
    execute: async (query: string) => {
      sql.push(query);
      const rows = rowsFor(query);
      return { result: { columns: [], rows, rowCount: rows.length, executionTimeMs: 1 } };
    },
  };
  const wae: WaeExecutor = {
    query: async (query: string) => {
      sql.push(query);
      return rowsFor(query);
    },
  };
  const deps: EngineDeps = { lake, wae, waeDataset: "loglane_telemetry_events", waeEarliestMs, now: () => NOW };
  return { deps, sql };
}

function whereClauses(query: string): string[] {
  return query
    .split(/\bWHERE\b/)
    .slice(1)
    .map((rest) => rest.trim());
}

function expectScoped(sql: string[], workspaceId = WS) {
  expect(sql.length).toBeGreaterThan(0);
  for (const query of sql) {
    const wheres = whereClauses(query);
    expect(wheres.length).toBeGreaterThan(0);
    for (const where of wheres) {
      const first = where.split("\n")[0]?.trim();
      expect([workspaceClause(workspaceId, "lake"), workspaceClause(workspaceId, "wae")]).toContain(first as string);
    }
  }
}

const VIEWS: View[] = ["events", "calculations", "traces", "invocations", "patterns"];
const CALCULATIONS: Calculation[] = [{ operator: "count" }, { operator: "p90", key: "$metadata.duration" }, { operator: "heatmap", key: "$metadata.duration" }];

describe("every query path names the workspace first", () => {
  for (const [name, timeframe] of [
    ["recent", recent],
    ["old", old],
  ] as const) {
    test(`every view, ${name} window`, async () => {
      const { deps, sql } = recorder();
      for (const view of VIEWS) {
        await runQuery(deps, {
          workspaceId: WS,
          timeframe,
          view,
          parameters: {
            datasets: ["otel"],
            calculations: view === "calculations" ? CALCULATIONS : undefined,
            groupBys: view === "calculations" ? [{ type: "string", value: "$metadata.service" }] : undefined,
          },
        });
        // Ungrouped, so heatmaps and their summaries run too.
        if (view === "calculations") await runQuery(deps, { workspaceId: WS, timeframe, view, parameters: { calculations: CALCULATIONS } });
      }
      expectScoped(sql);
      if (name === "old") expect(sql.every((query) => !query.includes("index1"))).toBe(true);
    });
  }

  test("a recent window reads Analytics Engine, also by workspace, with the dataset as a blob", async () => {
    const { deps, sql } = recorder();
    await runQuery(deps, { workspaceId: WS, timeframe: recent, view: "calculations", parameters: { datasets: ["otel"], calculations: [{ operator: "count" }] } });
    const wae = sql.filter((query) => query.includes("FORMAT JSON"));
    expect(wae.length).toBeGreaterThan(0);
    for (const query of wae) {
      expect(query).toContain(`WHERE index1 = '${WS}'\n`);
      expect(query).toContain(`blob1 IN ('otel')`);
      expect(query).not.toContain("index1 IN");
    }
  });

  test("keys, values on both engines, outliers and pattern tokens", async () => {
    const { deps, sql } = recorder();
    await runKeys(deps, { workspaceId: WS, timeframe: recent });
    await runValues(deps, { workspaceId: WS, timeframe: recent, key: "$metadata.service", type: "string" });
    await runValues(deps, { workspaceId: WS, timeframe: old, key: "$metadata.service", type: "string" });
    await runValues(deps, { workspaceId: WS, timeframe: recent, key: "user.id", type: "string", needle: { value: "a" } });
    await runOutliers(deps, { workspaceId: WS, timeframe: recent, selection: { from: recent.from, to: recent.from + 60_000, key: "$metadata.duration", min: 1, max: 10 } });
    await runPatternTokens(deps, { workspaceId: WS, timeframe: recent, pattern: "user <n> missing", field: "messageTemplate" });
    expectScoped(sql);
    expect(sql.some((query) => query.includes("FORMAT JSON"))).toBe(true);
  });

  test("services, breakdowns, the service map and metrics", async () => {
    const { deps, sql } = recorder();
    for (const timeframe of [recent, old]) {
      await listServices(deps, WS, timeframe);
      await listServices(deps, WS, timeframe, { service: "api" });
      await serviceBreakdown(deps, WS, timeframe, "api", "dependencies");
      await computeServiceMap(deps, WS, timeframe);
      await listMetrics(deps, WS, timeframe);
      await metricSeries(deps, { workspaceId: WS, timeframe, metric: "http.requests", mode: "rate" });
      await metricSeries(deps, { workspaceId: WS, timeframe, metric: "http.duration", mode: "percentile" });
    }
    expectScoped(sql);
    expect(sql.some((query) => query.includes("index1 = "))).toBe(true);
    expect(sql.some((query) => query.includes(`"workspaceId" = `))).toBe(true);
  });

  test("two workspaces get two different filters", async () => {
    const other = "ws_0000000000000000000000000000000b";
    const a = recorder();
    const b = recorder();
    await runQuery(a.deps, { workspaceId: WS, timeframe: old, view: "events" });
    await runQuery(b.deps, { workspaceId: other, timeframe: old, view: "events" });
    expectScoped(a.sql, WS);
    expectScoped(b.sql, other);
    expect(b.sql.join("\n")).not.toContain(WS);
  });
});

describe("an invalid workspace id is refused before any SQL", () => {
  const BAD = ["", "acme", "ws_short", `${WS}' OR '1'='1`, "WS_0000000000000000000000000000000A", `${WS}\n`, "ws_0000000000000000000000000000000-"];

  test("the id check", () => {
    expect(assertWorkspaceId(WS)).toBe(WS);
    for (const bad of BAD) expect(() => assertWorkspaceId(bad)).toThrow("Telemetry query has no valid workspace");
    expect(() => assertWorkspaceId(undefined)).toThrow("Telemetry query has no valid workspace");
  });

  test("every entry point", async () => {
    const { deps, sql } = recorder();
    const message = "Telemetry query has no valid workspace";
    for (const workspaceId of [...BAD, undefined as unknown as string]) {
      for (const view of VIEWS) await expect(runQuery(deps, { workspaceId, timeframe: recent, view })).rejects.toThrow(message);
      await expect(runKeys(deps, { workspaceId, timeframe: recent })).rejects.toThrow(message);
      await expect(runValues(deps, { workspaceId, timeframe: recent, key: "$metadata.service", type: "string" })).rejects.toThrow(message);
      await expect(runOutliers(deps, { workspaceId, timeframe: recent, selection: { from: recent.from, to: recent.to } })).rejects.toThrow(message);
      await expect(runPatternTokens(deps, { workspaceId, timeframe: recent, pattern: "x <n>", field: "messageTemplate" })).rejects.toThrow(message);
      await expect(listServices(deps, workspaceId, recent)).rejects.toThrow(message);
      await expect(serviceBreakdown(deps, workspaceId, recent, "api", "endpoints")).rejects.toThrow(message);
      await expect(computeServiceMap(deps, workspaceId, recent)).rejects.toThrow(message);
      await expect(listMetrics(deps, workspaceId, recent)).rejects.toThrow(message);
      await expect(metricSeries(deps, { workspaceId, timeframe: recent, metric: "m", mode: "rate" })).rejects.toThrow(message);
    }
    expect(sql).toEqual([]);
  });

  test("the refusal is a 400", async () => {
    const { deps } = recorder();
    const error = await runQuery(deps, { workspaceId: "nope", timeframe: recent, view: "events" }).catch((e: unknown) => e);
    expect((error as { statusCode?: number }).statusCode).toBe(400);
  });
});
