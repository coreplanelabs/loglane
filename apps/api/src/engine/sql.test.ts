import { FAST_PATH_COLUMNS_SINCE_MS } from "@loglane/receptors/processor/fast-path";
import { describe, expect, test } from "bun:test";
import { lakeValueSql, resolveKey, waeColumn } from "./fields";
import { assertKey, splitList, sqlNumber, sqlString } from "./sql";

describe("sqlString", () => {
  test("doubles single quotes for the lake", () => {
    expect(sqlString("it's", "lake")).toBe("'it''s'");
    expect(sqlString("x' OR '1'='1", "lake")).toBe("'x'' OR ''1''=''1'");
  });

  test("keeps backslashes literal for the lake", () => {
    expect(sqlString("a\\'b", "lake")).toBe("'a\\''b'");
  });

  test("escapes backslashes before quotes for Analytics Engine", () => {
    expect(sqlString("it's", "wae")).toBe("'it\\'s'");
    expect(sqlString("a\\' OR 1=1 --", "wae")).toBe("'a\\\\\\' OR 1=1 --'");
  });

  test("refuses a NUL character and an oversized value", () => {
    expect(() => sqlString("a\u0000b", "lake")).toThrow("Telemetry query value contains a NUL character");
    expect(() => sqlString("x".repeat(5000), "lake")).toThrow("Telemetry query value is too long");
  });
});

describe("sqlNumber", () => {
  test("accepts finite numbers and numeric strings only", () => {
    expect(sqlNumber(42)).toBe("42");
    expect(sqlNumber("1.5")).toBe("1.5");
    expect(() => sqlNumber("1; DROP TABLE x")).toThrow("Telemetry filter value is not a number");
    expect(() => sqlNumber(Number.POSITIVE_INFINITY)).toThrow();
    expect(() => sqlNumber("")).toThrow();
  });
});

describe("assertKey", () => {
  test.each(["$metadata.service", "http.route", "k8s.pod/name", "user@id", "a-b:c"])("accepts %s", (key) => {
    expect(assertKey(key)).toBe(key);
  });

  test.each(["", "a'b", "a b", 'a"b', "a;b", "x".repeat(257)])("refuses %p", (key) => {
    expect(() => assertKey(key)).toThrow("Telemetry key is not valid");
  });
});

describe("splitList", () => {
  test("splits and trims a comma-separated value", () => {
    expect(splitList(" a, b ,,c ")).toEqual(["a", "b", "c"]);
  });

  test("refuses an empty list", () => {
    expect(() => splitList(" , ")).toThrow("Telemetry list filter has no values");
  });
});

describe("key resolution", () => {
  test("reads a fixed field from its lake column", () => {
    expect(lakeValueSql(resolveKey("$metadata.duration", undefined))).toBe('"durationMs"');
    expect(lakeValueSql(resolveKey("dataset", undefined))).toBe('"dataset"');
  });

  test("reads attributes from the name and value lists", () => {
    expect(lakeValueSql(resolveKey("http.route", "string"))).toBe(`"attrValues"[CAST(array_position("attrNames", 'http.route') AS BIGINT)]`);
    expect(lakeValueSql(resolveKey("http.status", "number"))).toBe(`"numAttrValues"[CAST(array_position("numAttrNames", 'http.status') AS BIGINT)]`);
  });

  test("refuses an unknown metadata field", () => {
    expect(() => resolveKey("$metadata.nope", "string")).toThrow("Telemetry metadata key is not known");
  });

  test("maps only same-meaning fields to Analytics Engine columns", () => {
    expect(waeColumn(resolveKey("dataset", undefined))).toEqual({ column: "blob1", valueType: "string" });
    expect(waeColumn(resolveKey("$metadata.service", undefined))).toEqual({ column: "blob3", valueType: "string" });
    expect(waeColumn(resolveKey("$metadata.duration", undefined))).toEqual({ column: "double2", valueType: "number" });
    expect(waeColumn(resolveKey("$metadata.statusCode", undefined))).toEqual({ column: "double3", valueType: "number" });
    expect(waeColumn(resolveKey("$metadata.spanName", undefined))).toEqual({ column: "blob5", valueType: "string", since: FAST_PATH_COLUMNS_SINCE_MS });
    expect(waeColumn(resolveKey("$metadata.message", undefined))).toEqual({ column: "blob8", valueType: "string", since: FAST_PATH_COLUMNS_SINCE_MS });
    expect(waeColumn(resolveKey("$span.kind", undefined))).toEqual({ column: "blob6", valueType: "string", since: FAST_PATH_COLUMNS_SINCE_MS });
    expect(waeColumn(resolveKey("$span.method", undefined))).toEqual({ column: "blob20", valueType: "string", since: FAST_PATH_COLUMNS_SINCE_MS });
    expect(waeColumn(resolveKey("value", "number"))).toEqual({ column: "double8", valueType: "number", since: FAST_PATH_COLUMNS_SINCE_MS, signed: true });
    // Its blob now holds the span system.
    expect(waeColumn(resolveKey("$metadata.requestId", undefined))).toBeNull();
    expect(waeColumn(resolveKey("$metadata.url", undefined))).toBeNull();
    expect(waeColumn(resolveKey("http.route", "string"))).toBeNull();
    expect(waeColumn(resolveKey("value", "string"))).toBeNull();
  });
});
