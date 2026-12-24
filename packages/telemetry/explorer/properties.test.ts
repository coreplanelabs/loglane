import { expect, setDefaultTimeout, test } from "bun:test";
import * as hegel from "@hegeldev/hegel";
import * as gs from "@hegeldev/hegel/generators";
import { CALCULATION_OPERATORS, decodeExplorerQuery, EXPLORER_VIEWS, encodeExplorerQuery, FILTER_OPERATIONS, MAX_RANGE_MS, sanitizeExplorerQuery, VALUE_TYPES } from "./index";

// Generating whole queries takes seconds on a busy CI runner, past Bun's default of 5.
setDefaultTimeout(60_000);
const json = gs.recursive<unknown>(gs.oneOf<unknown>(gs.none(), gs.booleans(), gs.integers(), gs.text()), (inner) =>
  gs.oneOf<unknown>(
    gs.arrays(inner, { maxSize: 4 }),
    gs.maps(gs.text(), inner, { maxSize: 4 }).map((entries) => Object.fromEntries(entries)),
  ),
);
// Each field is either plausible or anything at all, the way a URL edited by hand would be.
const or = <T>(plausible: gs.PrintableGenerator<T>) => gs.oneOf<unknown>(plausible, json);
const queries = gs.record({
  view: or(gs.sampledFrom([...EXPLORER_VIEWS])),
  range: or(gs.oneOf<unknown>(gs.record({ kind: gs.just("relative"), ms: gs.integers() }), gs.record({ kind: gs.just("absolute"), from: gs.integers(), to: gs.integers() }))),
  bucketMs: or(gs.integers()),
  datasets: or(gs.arrays(gs.text(), { maxSize: 5 })),
  calculations: or(gs.arrays(gs.record({ operator: gs.sampledFrom([...CALCULATION_OPERATORS]), key: gs.text(), alias: gs.text() }), { maxSize: 12 })),
  filters: or(
    gs.arrays(gs.record({ key: gs.text(), type: gs.sampledFrom([...VALUE_TYPES]), operation: gs.sampledFrom([...FILTER_OPERATIONS]), value: or(gs.text()) }), { maxSize: 5 }),
  ),
  groupBys: or(gs.arrays(gs.record({ value: gs.text(), type: gs.sampledFrom([...VALUE_TYPES]) }), { maxSize: 7 })),
  needle: or(gs.record({ value: gs.text(), isRegex: gs.booleans() })),
  orderBy: or(gs.record({ value: gs.text(), order: gs.text() })),
  limit: or(gs.floats({ allowNan: false, allowInfinity: false })),
});

test("a query survives its URL", () =>
  hegel.test((tc) => {
    const query = sanitizeExplorerQuery(tc.draw(queries));
    expect(decodeExplorerQuery(encodeExplorerQuery(query))).toEqual(query);
  }));

test("sanitizing gives a query within the limits, whatever goes in", () =>
  hegel.test((tc) => {
    const query = sanitizeExplorerQuery(tc.draw(or(queries)));
    expect(sanitizeExplorerQuery(query)).toEqual(query);
    expect(query.range.kind === "relative" ? query.range.ms : query.range.to - query.range.from).toBeLessThanOrEqual(MAX_RANGE_MS);
    expect(query.calculations.length).toBeLessThanOrEqual(10);
  }));

test("any text in the URL opens a query", () =>
  hegel.test((tc) => {
    expect(EXPLORER_VIEWS).toContain(decodeExplorerQuery(tc.draw(gs.text())).view);
  }));
