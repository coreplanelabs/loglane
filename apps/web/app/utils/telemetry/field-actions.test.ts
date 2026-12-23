import { expect, test } from "bun:test";
import { fieldKey, fieldRow, rowFilter, withCalculation, withFilter, withGroupBy } from "./field-actions";
import { defaultExplorerQuery } from "./query";

test("a path is its query key without root", () => {
  expect(fieldKey("root.messaging.system")).toBe("messaging.system");
  expect(fieldKey('root["key with space"]')).toBe("key with space");
  expect(fieldKey("root.$metadata.service")).toBe("$metadata.service");
  expect(fieldKey("root.dataset")).toBe("dataset");
});

test("array items, the timestamp and unknown metadata are not fields", () => {
  expect(fieldKey("root.tags[0]")).toBeNull();
  expect(fieldKey("root.timestamp")).toBeNull();
  expect(fieldKey("root.$metadata.id")).toBeNull();
  expect(fieldKey("root")).toBeNull();
});

test("a row takes its type from its value", () => {
  expect(fieldRow("root.$metadata.duration", 3)).toEqual({ key: "$metadata.duration", type: "number", value: 3 });
  expect(fieldRow("root.ok", true)).toEqual({ key: "ok", type: "boolean", value: true });
  expect(fieldRow("root.x", null)).toEqual({ key: "x", type: "string", value: null });
});

test("excluding a value that was filtered on flips the filter", () => {
  const row = { key: "service.name", type: "string" as const, value: "api" };
  const filtered = withFilter(defaultExplorerQuery(), rowFilter(row, "eq"));
  expect(filtered.filters).toEqual([{ key: "service.name", type: "string", operation: "eq", value: "api" }]);
  expect(withFilter(filtered, rowFilter(row, "eq")).filters).toHaveLength(1);
  expect(withFilter(filtered, rowFilter(row, "neq")).filters).toEqual([{ key: "service.name", type: "string", operation: "neq", value: "api" }]);
  expect(rowFilter(row, "exists")).toEqual({ key: "service.name", type: "string", operation: "exists" });
});

test("grouping and charting move to the visualisation once", () => {
  const row = { key: "$metadata.duration", type: "number" as const, value: 3 };
  const query = { ...defaultExplorerQuery(), view: "events" as const };
  const grouped = withGroupBy(withGroupBy(query, row), row);
  expect(grouped.view).toBe("calculations");
  expect(grouped.groupBys).toEqual([{ type: "number", value: "$metadata.duration" }]);
  const charted = withCalculation(withCalculation(query, row, "p90"), row, "p90");
  expect(charted.calculations.filter((calculation) => calculation.operator === "p90")).toEqual([{ operator: "p90", key: "$metadata.duration", keyType: "number" }]);
});
