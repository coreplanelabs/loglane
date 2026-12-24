import { expect, test } from "bun:test";
import { conditionProblem, evaluateCondition, matchesPattern } from "./endpoint-conditions";

const seen = {
  status: 200,
  connected: true,
  responseTimeMs: 120,
  body: JSON.stringify({ status: "UP", user: { name: "john.doe" }, data: [{ id: 1 }], "a.b": "ok", age: 1, id: 1 }),
};
const ok = (condition: string, observation = seen) => evaluateCondition(condition, observation).ok;

test("the conditions in Gatus's documentation pass and fail as it says", () => {
  for (const condition of [
    "[STATUS] == 200",
    "[STATUS] < 300",
    "[STATUS] == any(200, 429)",
    "[CONNECTED] == true",
    "[RESPONSE_TIME] < 500",
    "[RESPONSE_TIME] < 1s",
    "[BODY].status == UP",
    "[BODY].user.name == john.doe",
    "[BODY].data[0].id == 1",
    '[BODY]["a.b"] == ok',
    "[BODY].age == [BODY].id",
    "len([BODY].data) < 5",
    "len([BODY].user.name) == 8",
    "has([BODY].errors) == false",
    "has([BODY].data) == true",
    "[BODY].user.name == pat(john*)",
    "[BODY] == pat(*UP*)",
    "[BODY].id == any(1, 2)",
  ])
    expect([condition, ok(condition)]).toEqual([condition, true]);
  for (const condition of [
    "[STATUS] != 200",
    "[STATUS] > 400",
    "[RESPONSE_TIME] < 100",
    "[BODY].status == DOWN",
    "[BODY].nope == 1",
    "[BODY].nope > 1",
    "[BODY].user.name == pat(bob*)",
  ])
    expect([condition, ok(condition)]).toEqual([condition, false]);
});

test("a failed condition says what it saw", () => {
  expect(evaluateCondition("[STATUS] == 200", { ...seen, status: 503 })).toEqual({ condition: "[STATUS] == 200", ok: false, actual: "503" });
  expect(evaluateCondition("[BODY].nope == 1", seen).actual).toBe("(missing)");
  expect(ok("[BODY] == OK", { ...seen, body: "OK\n" })).toBe(true);
  expect(ok("[BODY].constructor.name == Object")).toBe(false);
});

test("problems are found before saving", () => {
  expect(conditionProblem("[STATUS] == 200")).toBeNull();
  expect(conditionProblem("[STATUS]==200")).toContain("spaces around");
  expect(conditionProblem("[CERTIFICATE_EXPIRATION] > 48h")).toContain("not available");
  expect(conditionProblem("[NOPE] == 1")).toContain("not a known");
  expect(conditionProblem("[STATUS] < any(1, 2)")).toContain("only with");
  expect(conditionProblem("1 == 1")).toContain("from the response");
  expect(conditionProblem("[BODY]..x == 1")).toContain("not a path");
});

test("patterns", () => {
  expect(matchesPattern("*", "")).toBe(true);
  expect(matchesPattern("a*b*c", "a--b--c")).toBe(true);
  expect(matchesPattern("a*a", "a")).toBe(false);
  expect(matchesPattern("abc", "abcd")).toBe(false);
});

test("extra spaces are fine, and a long run of them does not slow parsing", () => {
  expect(ok("  [STATUS]   ==   200  ")).toBe(true);
  for (const missing of ["== 200", "[STATUS] ==", "[STATUS]"]) expect(conditionProblem(missing)).toContain("spaces around");
  const started = performance.now();
  expect(evaluateCondition(`a${" ".repeat(200_000)}b`, seen).ok).toBe(false);
  expect(evaluateCondition(`a < ${" ".repeat(200_000)}\n`, seen).ok).toBe(false);
  expect(performance.now() - started).toBeLessThan(1_000);
});
