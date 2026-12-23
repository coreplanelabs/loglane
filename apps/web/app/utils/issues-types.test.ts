import { expect, test } from "bun:test";
import { ISSUE_ID_ATTRIBUTE, issueOccurrencesQuery, issueStatusMeta, issueTabFrom, issueTitle } from "./issues-types";
import { buildQueryRequest, decodeExplorerQuery, encodeExplorerQuery } from "./telemetry/query";

test("the occurrences query filters on the issue attribute and survives the explorer URL", () => {
  const query = issueOccurrencesQuery("iss_abc", { kind: "relative", ms: 3_600_000 }, "calculations");
  expect(decodeExplorerQuery(encodeExplorerQuery(query))).toEqual(query);
  const request = buildQueryRequest(query, { now: 10_000_000 });
  expect(request.parameters?.filters).toEqual([{ key: ISSUE_ID_ATTRIBUTE, type: "string", operation: "eq", value: "iss_abc" }]);
  expect(request.parameters?.calculations).toEqual([{ operator: "count" }]);
  expect(issueOccurrencesQuery("iss_abc", { kind: "relative", ms: 1 }, "events").calculations).toEqual([]);
});

test("status reads regressed until someone changes it", () => {
  expect(issueStatusMeta({ status: "open", regressedAt: 20, resolvedAt: 10 }).label).toBe("Regressed");
  expect(issueStatusMeta({ status: "open", regressedAt: null, resolvedAt: null }).label).toBe("Open");
  expect(issueStatusMeta({ status: "resolved", regressedAt: 20, resolvedAt: 30 }).label).toBe("Resolved");
  expect(issueStatusMeta({ status: "ignored", regressedAt: null, resolvedAt: null }).label).toBe("Ignored");
});

test("titles and tabs", () => {
  expect(issueTitle({ exceptionType: "TypeError", message: "boom" })).toBe("TypeError: boom");
  expect(issueTitle({ exceptionType: "Error", message: "Error" })).toBe("Error");
  expect(issueTabFrom("resolved")).toBe("resolved");
  expect(issueTabFrom("nope")).toBe("open");
});
