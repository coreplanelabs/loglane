import { expect, test } from "bun:test";
import { deterministicId, exampleId, newId, resourceIdRegex, resourcePrefixes, type ResourceType } from "./ids";
import { randomString } from "./slugify";

test("ids have their type's prefix and length, and sort by creation", () => {
  for (const type of Object.keys(resourcePrefixes) as ResourceType[]) {
    expect(newId(type)).toMatch(resourceIdRegex(type));
    expect(exampleId(type)).toMatch(resourceIdRegex(type));
  }
  const first = newId("dashboard", 1_700_000_000_000);
  const second = newId("dashboard", 1_700_000_000_000);
  expect(first < second).toBe(true);
});

test("deterministic ids depend only on the seed", async () => {
  expect(await deterministicId("issue", "abc")).toBe(await deterministicId("issue", "abc"));
  expect(await deterministicId("issue", "abc")).not.toBe(await deterministicId("issue", "abd"));
  expect(await deterministicId("issue", "abc")).toMatch(resourceIdRegex("issue"));
});

test("random characters are spread evenly over the alphabet", () => {
  const counts = new Map<string, number>();
  for (const char of randomString(360_000)) counts.set(char, (counts.get(char) ?? 0) + 1);
  expect(counts.size).toBe(36);
  // 10,000 each. With a plain modulo the first four come up about 11,250 times.
  for (const count of counts.values()) expect(Math.abs(count - 10_000)).toBeLessThan(700);
});
