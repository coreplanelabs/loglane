import { expect, test } from "bun:test";
import { customGrainMs, ingestionStats } from "./ingestion-stats";

const MINUTE = 60_000;
const WS = "ws_0000000000000000000000000000000a";
const HOUR = 60 * MINUTE;

test("a custom range gets the largest grain that still draws 24 buckets", () => {
  expect(customGrainMs(10 * MINUTE)).toBe(MINUTE);
  expect(customGrainMs(2 * HOUR)).toBe(5 * MINUTE);
  expect(customGrainMs(24 * HOUR)).toBe(HOUR);
  expect(customGrainMs(30 * 24 * HOUR)).toBe(24 * HOUR);
});

test("a custom range bounds every query at both ends and buckets only inside it", async () => {
  const sql: string[] = [];
  const from = Date.parse("2026-12-07T10:00:00Z");
  const to = Date.parse("2026-12-07T12:00:00Z");
  const stats = await ingestionStats({ query: async (query) => (sql.push(query), []) }, "metrics", { from, to }, WS);
  expect(stats.window).toBe("custom");
  expect(stats.grainMs).toBe(5 * MINUTE);
  expect(stats.series).toHaveLength(24);
  expect(stats.series[0]?.time).toBe("2026-12-07T10:00:00Z");
  expect(stats.series.at(-1)?.time).toBe("2026-12-07T11:55:00Z");
  for (const query of sql) expect(query).toContain(`timestamp >= toDateTime(${from / 1000}) AND timestamp < toDateTime(${to / 1000})`);
});

test("a preset window runs to now with no upper bound", async () => {
  const sql: string[] = [];
  const stats = await ingestionStats({ query: async (query) => (sql.push(query), []) }, "metrics", "1d", WS, Date.parse("2026-12-07T12:30:00Z"));
  expect(stats.window).toBe("1d");
  expect(stats.series).toHaveLength(24);
  for (const query of sql) expect(query).not.toContain("timestamp <");
});

test("every query reads only the workspace's receptor points, first thing in its WHERE", async () => {
  const sql: string[] = [];
  await ingestionStats({ query: async (query) => (sql.push(query), []) }, "metrics", "7d", WS);
  expect(sql).toHaveLength(4);
  for (const query of sql) expect(query.split("WHERE")[1]?.trim().startsWith(`index1 = '${WS}' AND `)).toBe(true);
});

test("an invalid workspace id is refused before any query runs", async () => {
  const sql: string[] = [];
  const wae = { query: async (query: string) => (sql.push(query), []) };
  for (const bad of ["", "ws_short", "ws_0000000000000000000000000000000a' OR 1=1 --", "WS_0000000000000000000000000000000A"]) {
    await expect(ingestionStats(wae, "metrics", "1d", bad)).rejects.toThrow("Telemetry query has no valid workspace");
  }
  expect(sql).toEqual([]);
});
