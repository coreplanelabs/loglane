import { expect, test } from "bun:test";
import { defaultRuleDraft, formatSeconds, formatValue, heartbeatExamples, incidentLabel, incidentStatusMeta, ruleProblem, ruleSummary } from "./alerts-types";
import { defaultExplorerQuery } from "./telemetry/query";

test("values and durations read plainly", () => {
  expect(formatValue(null)).toBe("no data");
  expect(formatValue(1234)).toBe("1,234");
  expect(formatValue(0.123456)).toBe("0.1235");
  expect(formatSeconds(3600)).toBe("1 h");
  expect(formatSeconds(86_400 * 2)).toBe("2 d");
  expect(formatSeconds(300)).toBe("5 min");
  expect(formatSeconds(90)).toBe("90 s");
  expect(ruleSummary({ comparator: "gte", threshold: 5, windowMinutes: 10 })).toBe("is at or above 5 over 10 min");
});

test("a rule needs a name, a complete query and a sane window", () => {
  const draft = { ...defaultRuleDraft(defaultExplorerQuery()), name: "Errors" };
  expect(ruleProblem(draft, true)).toBeNull();
  expect(ruleProblem({ ...draft, name: " " }, true)).toBe("Give the rule a name.");
  expect(ruleProblem(draft, false)).toContain("calculation");
  expect(ruleProblem({ ...draft, threshold: Number.NaN }, true)).toBe("Enter a threshold.");
  expect(ruleProblem({ ...draft, windowMinutes: 0 }, true)).toContain("window");
});

test("heartbeat examples ping the URL and its /fail form", () => {
  const [ok, fail] = heartbeatExamples("https://events.example.com/hb/hb_x");
  expect(ok?.code).toContain("https://events.example.com/hb/hb_x");
  expect(fail?.code).toContain("https://events.example.com/hb/hb_x/fail");
});

test("an incident's status reads open, acknowledged or resolved", () => {
  expect(incidentStatusMeta({ status: "open", acknowledgedAt: null }).label).toBe("Open");
  expect(incidentStatusMeta({ status: "open", acknowledgedAt: 1 }).label).toBe("Acknowledged");
  expect(incidentStatusMeta({ status: "resolved", acknowledgedAt: 1 }).label).toBe("Resolved");
});

test("an incident is named by its title and the minute it opened", () => {
  expect(incidentLabel({ title: "Checkout errors", openedAt: Date.UTC(2026, 11, 7, 13, 36, 23) })).toBe("Checkout errors · Dec 7, 13:36");
});
