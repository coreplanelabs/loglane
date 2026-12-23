import { expect, test } from "bun:test";
import { alertScheduleProblem, minIntervalFor } from "./alert-schedule";

test("at most five checks per window", () => {
  expect(minIntervalFor(5)).toBe(1);
  expect(minIntervalFor(60)).toBe(12);
  expect(minIntervalFor(61)).toBe(13);
  expect(alertScheduleProblem({ windowMinutes: 5, evaluationIntervalMinutes: 1 })).toBeNull();
  expect(alertScheduleProblem({ windowMinutes: 60, evaluationIntervalMinutes: 12 })).toBeNull();
  expect(alertScheduleProblem({ windowMinutes: 60, evaluationIntervalMinutes: 5 })).toContain("every 12 minutes or more");
});

test("no gaps between checks", () => {
  expect(alertScheduleProblem({ windowMinutes: 10, evaluationIntervalMinutes: 10 })).toBeNull();
  expect(alertScheduleProblem({ windowMinutes: 10, evaluationIntervalMinutes: 15 })).toContain("misses what happens between checks");
});

test("reminders are 0 or at least the check interval", () => {
  expect(alertScheduleProblem({ windowMinutes: 30, evaluationIntervalMinutes: 10, renotifyMinutes: 0 })).toBeNull();
  expect(alertScheduleProblem({ windowMinutes: 30, evaluationIntervalMinutes: 10, renotifyMinutes: 60 })).toBeNull();
  expect(alertScheduleProblem({ windowMinutes: 30, evaluationIntervalMinutes: 10, renotifyMinutes: 5 })).toContain("remind every 10 minutes or more");
});

test("bounds", () => {
  expect(alertScheduleProblem({ windowMinutes: 0, evaluationIntervalMinutes: 1 })).toContain("window");
  expect(alertScheduleProblem({ windowMinutes: 1440, evaluationIntervalMinutes: 288 })).toBeNull();
  expect(alertScheduleProblem({ windowMinutes: 1440, evaluationIntervalMinutes: 1441 })).toContain("Check every");
});
