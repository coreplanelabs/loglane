import { describe, expect, test } from "bun:test";
import {
  clampPage,
  compareSortValues,
  formatSort,
  highlightSegments,
  matchesFilterValue,
  matchesFilters,
  matchesQuery,
  pageCount,
  pageRows,
  parseSort,
  sortRows,
} from "./record-list";

test("matchesFilterValue reads ~ as a substring", () => {
  expect(matchesFilterValue("Checkout API", "~api")).toBe(true);
  expect(matchesFilterValue(null, "~api")).toBe(false);
  expect(matchesFilterValue("a", "a,b")).toBe(true);
});

test("matchesFilters checks every key and skips empty ones", () => {
  const row = { view: "traces", createdBy: "ann" };
  expect(matchesFilters(row, { view: "traces", createdBy: "" })).toBe(true);
  expect(matchesFilters(row, { view: "traces", createdBy: "bob" })).toBe(false);
});

test("matchesQuery matches any field case-insensitively", () => {
  expect(matchesQuery(["Errors by route", null], "ROUTE")).toBe(true);
  expect(matchesQuery(["Errors"], "latency")).toBe(false);
  expect(matchesQuery([], "  ")).toBe(true);
});

test("highlightSegments cuts every match", () => {
  expect(highlightSegments("abcabc", "b")).toEqual([
    { text: "a", match: false },
    { text: "b", match: true },
    { text: "ca", match: false },
    { text: "b", match: true },
    { text: "c", match: false },
  ]);
  expect(highlightSegments("abc", "")).toEqual([{ text: "abc", match: false }]);
});

describe("sorting", () => {
  test("empty values sort last both ways", () => {
    expect(compareSortValues(null, 1, "asc")).toBe(1);
    expect(compareSortValues(null, 1, "desc")).toBe(1);
    expect(compareSortValues("", "", "asc")).toBe(0);
  });

  test("numbers and strings compare naturally", () => {
    expect(compareSortValues(2, 10, "asc")).toBeLessThan(0);
    expect(compareSortValues("item 2", "item 10", "asc")).toBeLessThan(0);
    expect(compareSortValues("a", "B", "desc")).toBeGreaterThan(0);
  });

  test("sortRows is stable and does not mutate", () => {
    const rows = [
      { id: 1, n: "b" },
      { id: 2, n: "a" },
      { id: 3, n: "b" },
    ];
    const sorted = sortRows(rows, { key: "n", direction: "asc" }, (row, key) => row[key as "n"]);
    expect(sorted.map((row) => row.id)).toEqual([2, 1, 3]);
    expect(rows[0]?.id).toBe(1);
  });

  test("parse and format the URL value", () => {
    expect(parseSort("name:asc")).toEqual({ key: "name", direction: "asc" });
    expect(parseSort("name")).toBeNull();
    expect(parseSort("")).toBeNull();
    expect(formatSort({ key: "updated", direction: "desc" })).toBe("updated:desc");
    expect(formatSort(null)).toBe("");
  });
});

describe("paging", () => {
  test("pageCount is at least one", () => {
    expect(pageCount(0, 20)).toBe(1);
    expect(pageCount(41, 20)).toBe(3);
  });

  test("clampPage keeps the page inside the rows", () => {
    expect(clampPage(5, 30, 20)).toBe(2);
    expect(clampPage(0, 30, 20)).toBe(1);
    expect(clampPage(Number.NaN, 30, 20)).toBe(1);
  });

  test("pageRows slices the clamped page", () => {
    const rows = Array.from({ length: 25 }, (_, index) => index);
    expect(pageRows(rows, 2, 10)).toEqual([10, 11, 12, 13, 14, 15, 16, 17, 18, 19]);
    expect(pageRows(rows, 9, 10)).toEqual([20, 21, 22, 23, 24]);
  });
});
