import { expect, test } from "bun:test";
import { lakeWhere } from "./lake-sql";
import { waeWhere } from "./wae-sql";

const scope = { workspaceId: "ws_0000000000000000000000000000000a", timeframe: { from: 0, to: 3_600_000 } };
// The fast path also names its Analytics Engine dataset (the table it reads from).
const waeScope = { ...scope, dataset: "loglane_telemetry_events" };

test("a query over every dataset leaves out the audit trail, on the lake and the fast path", () => {
  expect(lakeWhere(scope)).toContain(`"dataset" != 'loglane-audit'`);
  expect(waeWhere(waeScope)).toContain(`!= 'loglane-audit'`);
});

test("naming the audit trail reads it", () => {
  const where = lakeWhere({ ...scope, datasets: ["loglane-audit"] });
  expect(where).toContain(`"dataset" IN ('loglane-audit')`);
  expect(where).not.toContain("!=");
  expect(waeWhere({ ...waeScope, datasets: ["loglane-audit"] })).not.toContain("!=");
});
