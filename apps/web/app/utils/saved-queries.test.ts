import { expect, test } from "bun:test";
import type { SavedQuery } from "./api-types";
import { copyName, matchingSavedQuery } from "./saved-queries";
import { defaultExplorerQuery } from "./telemetry/query";

test("a copy gets the first free name, ignoring case", () => {
  expect(copyName("Errors", ["Errors"])).toBe("Errors (copy)");
  expect(copyName("Errors", ["Errors", "errors (COPY)"])).toBe("Errors (copy 2)");
  expect(copyName("Errors (copy)", ["Errors", "Errors (copy)"])).toBe("Errors (copy 2)");
});

test("a query matches the saved query that holds the same thing, whatever its key order", () => {
  const base = defaultExplorerQuery();
  const saved = { id: "qry_1", name: "Count", query: base } as SavedQuery;
  const reordered = Object.fromEntries(Object.entries(base).reverse());
  expect(matchingSavedQuery([saved], reordered)?.id).toBe("qry_1");
  expect(matchingSavedQuery([saved], { ...base, view: "events" })).toBeUndefined();
});
