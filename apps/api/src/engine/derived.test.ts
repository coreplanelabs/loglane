import { describe, expect, test } from "bun:test";
import { FAST_PATH_COLUMNS_SINCE_MS } from "@loglane/receptors/processor/fast-path";
import { engineForCalculations } from "./choose";
import { lakeValueSql, resolveKey } from "./fields";
import { lakeFiltersSql } from "./filters";
import { lakeCalculationSql } from "./lake-sql";

const timeframe = { from: 0, to: 3_600_000 };

// A recent window, after the newer Analytics Engine columns started holding their values.
const WINDOW = { timeframe: { from: FAST_PATH_COLUMNS_SINCE_MS + 3_600_000, to: FAST_PATH_COLUMNS_SINCE_MS + 7_200_000 }, now: FAST_PATH_COLUMNS_SINCE_MS + 7_200_000 };

describe("derived span keys", () => {
  test("read the lake columns ingest writes, and Analytics Engine once ingest writes them there", () => {
    const kind = resolveKey("$span.kind", "string");
    expect(kind.kind).toBe("derived");
    const sql = lakeValueSql(kind);
    expect(sql).toBe(`"kind"`);
    expect(lakeValueSql(resolveKey("$span.method", "string"))).toBe(`"spanMethod"`);
    expect(
      engineForCalculations({ ...WINDOW, calculations: [{ operator: "count" }], filters: [{ key: "$span.kind", type: "string", operation: "in", value: "server,consumer" }] }),
    ).toBe("fast-path");
    expect(engineForCalculations({ ...WINDOW, calculations: [{ operator: "count" }], groupBys: [{ type: "string", value: "$span.route" }] })).toBe("fast-path");
    // Before ingest wrote them, Analytics Engine holds nothing in the derived columns.
    const before = { ...WINDOW, timeframe: { from: FAST_PATH_COLUMNS_SINCE_MS - 3_600_000, to: FAST_PATH_COLUMNS_SINCE_MS + 3_600_000 } };
    expect(engineForCalculations({ ...before, calculations: [{ operator: "count" }], groupBys: [{ type: "string", value: "$span.route" }] })).toBe("lake");
    expect(engineForCalculations({ ...before, calculations: [{ operator: "count" }], groupBys: [{ type: "string", value: "$metadata.service" }] })).toBe("fast-path");
  });

  test("filter and group like any other key", () => {
    const filter = lakeFiltersSql([{ key: "$span.kind", type: "string", operation: "in", value: "server,consumer" }]);
    expect(filter).toBe(`"kind" IN ('server', 'consumer')`);
    const sql = lakeCalculationSql(
      { workspaceId: "ws_0000000000000000000000000000000a", timeframe },
      { calculations: [{ operator: "count" }], groupBys: [{ type: "string", value: "$span.target" }], limit: 10 },
    );
    expect(sql).toContain(`"target" AS "g0"`);
  });

  test("isError reads the boolean column as the text a boolean attribute is stored as", () => {
    expect(lakeFiltersSql([{ key: "$metadata.isError", type: "string", operation: "eq", value: "true" }])).toBe(
      `CASE WHEN "isError" THEN 'true' WHEN NOT "isError" THEN 'false' END = 'true'`,
    );
  });

  test("an unknown span key is a 400 that names the known ones", () => {
    expect(() => resolveKey("$span.nope", "string")).toThrow("Telemetry span key is not known");
  });

  test("an ordinary attribute is unaffected", () => {
    expect(resolveKey("http.route", "string")).toEqual({ kind: "attribute", key: "http.route", type: "string" });
  });
});
