import { describe, expect, test } from "bun:test";
import { FAST_PATH_COLUMNS_SINCE_MS } from "@loglane/receptors/processor/fast-path";
import { engineForCalculations, engineForCountSeries, engineForValues } from "./choose";
import { lakeFiltersSql, lakeNeedleSql, waeFiltersSql } from "./filters";
import type { FilterLeaf, FilterNode } from "@loglane/telemetry/query";

// A recent window, after the newer Analytics Engine columns started holding their values.
const WINDOW = { timeframe: { from: FAST_PATH_COLUMNS_SINCE_MS + 3_600_000, to: FAST_PATH_COLUMNS_SINCE_MS + 7_200_000 }, now: FAST_PATH_COLUMNS_SINCE_MS + 7_200_000 };

describe("lake filters", () => {
  test("builds each leaf operation", () => {
    const cases: Array<[FilterNode, string]> = [
      [{ key: "$metadata.service", operation: "eq", type: "string", value: "cart" }, `"service" = 'cart'`],
      [{ key: "$metadata.service", operation: "neq", type: "string", value: "cart" }, `("service" <> 'cart' OR "service" IS NULL)`],
      [{ key: "$metadata.statusCode", operation: "gte", type: "number", value: 500 }, `"statusCode" >= 500`],
      [{ key: "$metadata.level", operation: "in", type: "string", value: "error, warn" }, `"level" IN ('error', 'warn')`],
      [{ key: "$metadata.level", operation: "not_in", type: "string", value: "debug" }, `("level" NOT IN ('debug') OR "level" IS NULL)`],
      [{ key: "$metadata.error", operation: "exists", type: "string" }, `"error" IS NOT NULL`],
      [{ key: "user.id", operation: "is_null", type: "string" }, `NOT (array_has("attrNames", 'user.id'))`],
      [{ key: "$metadata.message", operation: "includes", type: "string", value: "timeout" }, `strpos("message", 'timeout') > 0`],
      [{ key: "$metadata.path", operation: "starts_with", type: "string", value: "/api" }, `starts_with("path", '/api')`],
      [{ key: "$metadata.path", operation: "ends_with", type: "string", value: ".json" }, `ends_with("path", '.json')`],
      [{ key: "$metadata.url", operation: "regex", type: "string", value: "^https://.*" }, `regexp_like("url", '^https://.*')`],
      [{ key: "http.status", operation: "lt", type: "number", value: "300" }, `"numAttrValues"[CAST(array_position("numAttrNames", 'http.status') AS BIGINT)] < 300`],
      [{ key: "cache.hit", operation: "eq", type: "boolean", value: true }, `"attrValues"[CAST(array_position("attrNames", 'cache.hit') AS BIGINT)] = 'true'`],
    ];
    for (const [filter, sql] of cases) expect(lakeFiltersSql([filter])).toBe(sql);
  });

  test("escapes injected quotes in values and refuses injected keys", () => {
    expect(lakeFiltersSql([{ key: "$metadata.service", operation: "eq", type: "string", value: "x' OR 1=1 --" }])).toBe(`"service" = 'x'' OR 1=1 --'`);
    expect(() => lakeFiltersSql([{ key: "a') OR (1=1", operation: "exists", type: "string" }])).toThrow("Telemetry key is not valid");
    expect(() => lakeFiltersSql([{ key: "$metadata.statusCode", operation: "eq", type: "number", value: "1 OR 1=1" }])).toThrow("Telemetry filter value is not a number");
  });

  test("combines nested groups with their own combination", () => {
    const filters: FilterNode[] = [
      { key: "$metadata.service", operation: "eq", type: "string", value: "cart" },
      {
        kind: "group",
        filterCombination: "or",
        filters: [
          { key: "$metadata.level", operation: "eq", type: "string", value: "error" },
          { key: "$metadata.statusCode", operation: "gte", type: "number", value: 500 },
        ],
      },
    ];
    expect(lakeFiltersSql(filters, "and")).toBe(`("service" = 'cart' AND ("level" = 'error' OR "statusCode" >= 500))`);
  });

  test("refuses groups nested deeper than four levels", () => {
    const leaf: FilterNode = { key: "$metadata.level", operation: "exists", type: "string" };
    let node: FilterNode = leaf;
    for (let i = 0; i < 5; i++) node = { kind: "group", filterCombination: "and", filters: [node] };
    expect(() => lakeFiltersSql([node])).toThrow("Telemetry filter groups are nested too deeply");
    let ok: FilterNode = leaf;
    for (let i = 0; i < 4; i++) ok = { kind: "group", filterCombination: "and", filters: [ok] };
    expect(lakeFiltersSql([ok])).toBe(`"level" IS NOT NULL`);
  });

  test("searches message, error, source and attribute values for a needle", () => {
    expect(lakeNeedleSql({ value: "Boom" })).toBe(
      `(strpos(lower("message"), 'boom') > 0 OR strpos(lower("error"), 'boom') > 0 OR strpos(lower("source"), 'boom') > 0 OR strpos(lower(array_to_string("attrValues", ' ')), 'boom') > 0)`,
    );
    expect(lakeNeedleSql({ value: "a.c", isRegex: true, matchCase: true })).toContain(`regexp_like("message", 'a.c')`);
  });
});

describe("Analytics Engine filters", () => {
  test("uses blob and double columns with the ClickHouse escape", () => {
    const filters: FilterNode[] = [
      { key: "$metadata.service", operation: "eq", type: "string", value: "it's" },
      { key: "$metadata.duration", operation: "exists", type: "number" },
      { key: "$metadata.level", operation: "is_null", type: "string" },
    ];
    expect(waeFiltersSql(filters)).toBe(`((blob3 != '' AND blob3 = 'it\\'s') AND double2 >= 0 AND blob4 = '')`);
  });

  test("keeps the lake's NULL meaning for an absent double", () => {
    const leaf = (operation: FilterLeaf["operation"], value?: number | string): FilterNode => ({ key: "$metadata.duration", operation, type: "number", value });
    expect(waeFiltersSql([leaf("lt", 100)])).toBe("(double2 >= 0 AND double2 < 100)");
    expect(waeFiltersSql([leaf("eq", 0)])).toBe("(double2 >= 0 AND double2 = 0)");
    expect(waeFiltersSql([leaf("in", "0, 200")])).toBe("(double2 >= 0 AND double2 IN (0, 200))");
    expect(waeFiltersSql([leaf("neq", 0)])).toBe("(double2 = -1 OR (double2 >= 0 AND double2 != 0))");
    expect(waeFiltersSql([leaf("neq", -1)])).toBe("(double2 = -1 OR (double2 >= 0 AND double2 != -1))");
    expect(waeFiltersSql([leaf("not_in", "-1, 0")])).toBe("(double2 = -1 OR (double2 >= 0 AND double2 NOT IN (-1, 0)))");
    expect(waeFiltersSql([leaf("exists")])).toBe("double2 >= 0");
    expect(waeFiltersSql([leaf("is_null")])).toBe("double2 = -1");
    expect(lakeFiltersSql([leaf("lt", 100)])).toBe(`"durationMs" < 100`);
    expect(lakeFiltersSql([leaf("neq", 0)])).toBe(`("durationMs" <> 0 OR "durationMs" IS NULL)`);
  });

  test("keeps the lake's NULL meaning for an absent blob", () => {
    const leaf = (operation: FilterLeaf["operation"], value?: string): FilterNode => ({ key: "$metadata.service", operation, type: "string", value });
    expect(waeFiltersSql([leaf("lt", "z")])).toBe("(blob3 != '' AND blob3 < 'z')");
    expect(waeFiltersSql([leaf("eq", "")])).toBe("(blob3 != '' AND blob3 = '')");
    expect(waeFiltersSql([leaf("in", "a, b")])).toBe("(blob3 != '' AND blob3 IN ('a', 'b'))");
    expect(waeFiltersSql([leaf("neq", "")])).toBe("(blob3 = '' OR (blob3 != '' AND blob3 != ''))");
    expect(waeFiltersSql([leaf("not_in", "a")])).toBe("(blob3 = '' OR (blob3 != '' AND blob3 NOT IN ('a')))");
  });
});

describe("engine choice", () => {
  const fixedFilter: FilterNode = { key: "$metadata.service", operation: "eq", type: "string", value: "cart" };

  test("answers fixed-field calculations from Analytics Engine", () => {
    expect(
      engineForCalculations({
        ...WINDOW,
        filters: [fixedFilter],
        calculations: [{ operator: "count" }, { operator: "p99", key: "$metadata.duration" }],
        groupBys: [{ type: "string", value: "$metadata.service" }],
      }),
    ).toBe("fast-path");
  });

  test("sends attribute keys, regex, unsafe substring filters, needles and stddev to the lake", () => {
    expect(engineForCalculations({ ...WINDOW, calculations: [{ operator: "avg", key: "http.latency" }] })).toBe("lake");
    expect(engineForCalculations({ ...WINDOW, calculations: [{ operator: "count" }], groupBys: [{ type: "string", value: "http.route" }] })).toBe("lake");
    expect(
      engineForCalculations({ ...WINDOW, filters: [{ key: "$metadata.service", operation: "regex", type: "string", value: "c.*" }], calculations: [{ operator: "count" }] }),
    ).toBe("lake");
    expect(
      engineForCalculations({ ...WINDOW, filters: [{ key: "$metadata.service", operation: "includes", type: "string", value: "c%" }], calculations: [{ operator: "count" }] }),
    ).toBe("lake");
    expect(
      engineForCalculations({ ...WINDOW, filters: [{ key: "$metadata.duration", operation: "includes", type: "number", value: "1" }], calculations: [{ operator: "count" }] }),
    ).toBe("lake");
    expect(engineForCalculations({ ...WINDOW, needle: { value: "x" }, calculations: [{ operator: "count" }] })).toBe("lake");
    expect(engineForCalculations({ ...WINDOW, calculations: [{ operator: "stddev", key: "$metadata.duration" }] })).toBe("lake");
    expect(engineForCalculations({ ...WINDOW, calculations: [{ operator: "avg", key: "$metadata.service" }] })).toBe("lake");
  });

  test("sends a having on a calculation other than the ordering one to the lake", () => {
    const calculations = [{ operator: "count" as const }, { operator: "p95" as const, key: "$metadata.duration", alias: "latency" }];
    const groupBys = [{ type: "string" as const, value: "$metadata.service" }];
    const having = { key: "count", operation: "gt" as const, value: 1 };
    expect(engineForCalculations({ ...WINDOW, calculations, groupBys, havings: [having] })).toBe("fast-path");
    expect(engineForCalculations({ ...WINDOW, calculations, groupBys, havings: [having], orderBy: { value: "latency" } })).toBe("lake");
    expect(engineForCalculations({ ...WINDOW, calculations, groupBys, havings: [{ ...having, key: "latency" }], orderBy: { value: "latency" } })).toBe("fast-path");
  });

  test("chooses the count series and values engines", () => {
    expect(engineForCountSeries({ ...WINDOW, filters: [fixedFilter] })).toBe("fast-path");
    expect(engineForCountSeries({ ...WINDOW, filters: [{ key: "user.id", operation: "exists", type: "string" }] })).toBe("lake");
    expect(engineForValues({ ...WINDOW, key: "$metadata.service", type: "string" })).toBe("fast-path");
    expect(engineForValues({ ...WINDOW, key: "$metadata.service", type: "string", needle: { value: "ca" } })).toBe("lake");
    expect(engineForValues({ ...WINDOW, key: "http.route", type: "string" })).toBe("lake");
  });

  test("answers message, error and substring filters from Analytics Engine", () => {
    const count = [{ operator: "count" as const }];
    expect(engineForCalculations({ ...WINDOW, filters: [{ key: "$metadata.message", operation: "includes", type: "string", value: "timeout" }], calculations: count })).toBe(
      "fast-path",
    );
    expect(engineForCalculations({ ...WINDOW, calculations: count, groupBys: [{ type: "string", value: "$metadata.error" }] })).toBe("fast-path");
    expect(engineForCalculations({ ...WINDOW, calculations: [{ operator: "avg", key: "value", keyType: "number" }] })).toBe("fast-path");
    expect(engineForCalculations({ ...WINDOW, calculations: count, groupBys: [{ type: "string", value: "$metadata.requestId" }] })).toBe("lake");
  });

  test("reads the lake past Analytics Engine's three months, unless retention keeps less", () => {
    const now = WINDOW.now + 200 * 86_400_000;
    const old = { timeframe: { from: now - 100 * 86_400_000, to: now }, now };
    expect(engineForCountSeries({ ...old, filters: [fixedFilter] })).toBe("lake");
    expect(engineForCountSeries({ ...old, filters: [fixedFilter], earliestMs: now - 30 * 86_400_000 })).toBe("fast-path");
  });
});

describe("Analytics Engine substring filters", () => {
  test("run as LIKE, startsWith and endsWith, with a missing value treated as the lake treats NULL", () => {
    const text = (operation: FilterLeaf["operation"]) => waeFiltersSql([{ key: "$metadata.message", type: "string", operation, value: "time out" }]);
    expect(text("includes")).toBe("(blob8 != '' AND blob8 LIKE '%time out%')");
    expect(text("not_includes")).toBe("(blob8 = '' OR (blob8 != '' AND blob8 NOT LIKE '%time out%'))");
    expect(text("starts_with")).toBe("(blob8 != '' AND startsWith(blob8, 'time out'))");
    expect(text("ends_with")).toBe("(blob8 != '' AND endsWith(blob8, 'time out'))");
  });
});
