import { expect, test } from "bun:test";
import { FEATURED_TEMPLATE_IDS } from "./dashboard-templates";
import { QUERY_CATALOG } from "./query-catalog";
import { comparedKeys, RECOMMENDED_TEMPLATES, recommendTemplates, serviceWeight, type SpanFacts } from "./template-recommendations";

const service = (id: string) => {
  const found = QUERY_CATALOG.find((entry) => entry.id === id);
  if (!found) throw new Error(id);
  return found;
};
const facts = (values: Record<string, Array<[string, number]>>, keys: string[] = []): SpanFacts => ({
  keys: new Set(keys),
  values: new Map(Object.entries(values).map(([key, entries]) => [key, entries.map(([value, count]) => ({ value, count }))])),
});

test("a workspace's spans pick Overview, then the services they call most, then the defaults", () => {
  const spans = facts({
    "$span.system": [
      ["postgresql", 500],
      ["redis", 200],
    ],
  });
  const ids = recommendTemplates(spans).map((template) => template.id);
  expect(ids).toHaveLength(RECOMMENDED_TEMPLATES);
  expect(ids.slice(0, 3)).toEqual(["general", "postgresql", "redis"]);
  expect(FEATURED_TEMPLATE_IDS as readonly string[]).toContain(ids[3] ?? "");
});

test("no spans, or none any service matches, falls back to the default picks", () => {
  expect(recommendTemplates(null).map((template) => template.id)).toEqual([...FEATURED_TEMPLATE_IDS]);
  expect(recommendTemplates(facts({ "$span.system": [["something-else", 9]] })).map((template) => template.id)).toEqual([...FEATURED_TEMPLATE_IDS]);
});

test("every filter of a service must keep spans, and the narrowest says how many", () => {
  const lambda = service("lambda");
  expect(serviceWeight(lambda, facts({ "$span.kind": [["server", 900]], "cloud.platform": [["aws_lambda", 40]] }))).toBe(40);
  expect(serviceWeight(lambda, facts({ "$span.kind": [["client", 900]], "cloud.platform": [["aws_lambda", 40]] }))).toBeNull();
  // `in` is a comma-separated list, matched exactly.
  expect(serviceWeight(service("mysql"), facts({ "$span.system": [["mariadb", 7]] }))).toBe(7);
});

test("values are read only for the fields the workspace's spans have, or that Loglane derives", () => {
  const keys = comparedKeys(new Set(["cloud.platform"]));
  expect(keys).toContain("cloud.platform");
  expect(keys).toContain("$span.system");
  expect(keys).not.toContain("rpc.service");
});
