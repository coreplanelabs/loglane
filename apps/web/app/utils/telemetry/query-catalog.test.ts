import { expect, test } from "bun:test";
import { LOGO_NAMES } from "@loglane/logos/names";
import { calculationAlias, isCompleteFilter, MAX_GROUP_LIMIT, sanitizeExplorerQuery } from "@loglane/telemetry/explorer";
import { CATALOG_GROUPS, CATALOG_QUERY_COUNT, FEATURED_QUERIES, QUERY_CATALOG, searchCatalog } from "./query-catalog";

const range = { kind: "relative", ms: 3_600_000 } as const;
const all = QUERY_CATALOG.flatMap((service) => service.queries.map((suggestion) => ({ service, suggestion })));

test("every catalog query is a whole, valid query that the sanitiser keeps as it is", () => {
  for (const { service, suggestion } of all) {
    const query = suggestion.query(range);
    const label = `${service.name}: ${suggestion.title}`;
    expect(sanitizeExplorerQuery(JSON.parse(JSON.stringify(query))), label).toEqual(query);
    expect(query.filters.every(isCompleteFilter), label).toBe(true);
    if (query.orderBy) expect(query.calculations.map(calculationAlias), label).toContain(query.orderBy.value);
    if (query.limit !== undefined) expect(query.limit, label).toBeLessThanOrEqual(MAX_GROUP_LIMIT);
  }
});

test("ids are unique, every service has queries, and logos exist", () => {
  const ids = all.map(({ suggestion }) => suggestion.id);
  expect(new Set(ids).size).toBe(ids.length);
  expect(new Set(QUERY_CATALOG.map((service) => service.id)).size).toBe(QUERY_CATALOG.length);
  for (const service of QUERY_CATALOG) {
    expect(service.queries.length, service.name).toBeGreaterThan(0);
    for (const logo of [service.logo, service.darkLogo]) if (logo) expect(LOGO_NAMES as readonly string[], `${service.name} logo`).toContain(logo);
  }
  for (const service of QUERY_CATALOG) expect(new Set(service.queries.map((query) => query.title)).size, `${service.name} titles`).toBe(service.queries.length);
  expect(suggestionTitles(FEATURED_QUERIES)).toHaveLength(6);
  expect(CATALOG_QUERY_COUNT).toBe(all.length);
});

test("the search finds services by name, keyword or heading, whatever the case", () => {
  expect(searchCatalog("").length).toBe(QUERY_CATALOG.length);
  expect(searchCatalog("  REDIS ").map((service) => service.id)).toEqual(expect.arrayContaining(["redis", "valkey", "elasticache", "azure-cache"]));
  const cloudflare = searchCatalog("cloudflare").map((service) => service.id);
  expect(cloudflare).toEqual(expect.arrayContaining(["cloudflare-workers", "cloudflare-d1", "durable-objects", "ai-gateway"]));
  expect(searchCatalog("aws").map((service) => service.id)).toEqual(expect.arrayContaining(["dynamodb", "sqs", "lambda", "kinesis", "secrets-manager", "bedrock"]));
  expect(searchCatalog("frameworks").map((service) => service.id)).toEqual(expect.arrayContaining(["django", "rails", "nextjs"]));
  expect(searchCatalog("zzz")).toEqual([]);
});

test("services sit under their headings, in the headings' order, each with plenty of queries", () => {
  const order = QUERY_CATALOG.map((service) => CATALOG_GROUPS.indexOf(service.group));
  expect(order).toEqual([...order].sort((a, b) => a - b));
  expect(QUERY_CATALOG.length).toBeGreaterThan(200);
  for (const service of QUERY_CATALOG) expect(service.queries.length, service.name).toBeGreaterThanOrEqual(service.id === "general" ? 9 : 10);
});

const suggestionTitles = (queries: { title: string }[]) => queries.map((query) => query.title);
