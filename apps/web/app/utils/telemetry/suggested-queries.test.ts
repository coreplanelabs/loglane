import { expect, test } from "bun:test";
import { calculationAlias, isCompleteFilter, sanitizeExplorerQuery } from "@loglane/telemetry/explorer";
import { SUGGESTED_QUERIES } from "./suggested-queries";

const range = { kind: "relative", ms: 86_400_000 } as const;

test("every suggestion is a whole, valid query that the sanitiser keeps as it is", () => {
  for (const suggestion of SUGGESTED_QUERIES) {
    const query = suggestion.query(range);
    expect(sanitizeExplorerQuery(JSON.parse(JSON.stringify(query)))).toEqual(query);
    expect(query.range).toEqual(range);
    expect(query.filters.every(isCompleteFilter)).toBe(true);
    if (query.orderBy) expect(query.calculations.map(calculationAlias)).toContain(query.orderBy.value);
  }
});

test("suggestion ids are unique", () => {
  expect(new Set(SUGGESTED_QUERIES.map((suggestion) => suggestion.id)).size).toBe(SUGGESTED_QUERIES.length);
});
