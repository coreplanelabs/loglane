import { describe, expect, test } from "bun:test";
import { buildSqlRequest, explorerMode, isNumericColumn, modeRoute, routeSql, sqlCell } from "./sql";

describe("the Explorer's mode in the URL", () => {
  test("is the builder unless the URL says SQL", () => {
    expect(explorerMode({})).toBe("builder");
    expect(explorerMode({ mode: ["sql"] })).toBe("builder");
    expect(explorerMode({ mode: "sql" })).toBe("sql");
  });

  test("switching keeps both queries, and leaves the saved query and the other mode's range behind", () => {
    const builder = { q: "abc", saved: "qry_1", outliers: "x" };
    const sql = modeRoute(builder, "sql", { kind: "relative", ms: 60_000 });
    expect(sql).toEqual({ q: "abc", mode: "sql", last: "60000" });
    expect(modeRoute({ ...sql, sql: "SELECT 1" }, "builder")).toEqual({ q: "abc", sql: "SELECT 1" });
    expect(modeRoute({ last: "5" }, "sql", { kind: "absolute", from: 1, to: 2 })).toEqual({ mode: "sql", from: "1", to: "2" });
  });

  test("a repeated or blank sql parameter is no query", () => {
    expect(routeSql({ sql: ["a", "b"] })).toBe("");
    expect(routeSql({ sql: "  " })).toBe("");
  });
});

test("a relative range ends when the query runs", () => {
  expect(buildSqlRequest("SELECT 1", { kind: "relative", ms: 1_000 }, 5_000)).toEqual({ query: "SELECT 1", timeframe: { from: 4_000, to: 5_000 } });
});

test("cells keep null apart from an empty string, and show lists as JSON", () => {
  expect([null, undefined, "", 0, false, ["a"]].map(sqlCell)).toEqual([null, null, "", "0", "false", '["a"]']);
});

test("numbers are told by the engine's type names", () => {
  expect(["int64", "float64", "decimal128", "string", "timestamp", "boolean"].map((type) => isNumericColumn({ name: "a", type }))).toEqual([true, true, true, false, false, false]);
});
