import { describe, expect, test } from "bun:test";
import { type MergedPattern, mergeTemplates, patternFilter, type TemplateCount } from "./patterns";

const row = (template: string, count: number, extra: Partial<TemplateCount> = {}): TemplateCount => ({ template, count, field: "messageTemplate", service: "api", ...extra });

describe("mergeTemplates", () => {
  test("merges templates of the same length whose words mostly agree", () => {
    const merged = mergeTemplates([row("User bob logged in", 2), row("User alice logged in", 5), row("User carol logged in", 1)]);
    expect(merged).toEqual([
      { pattern: "User <*> logged in", field: "messageTemplate", service: "api", count: 8, templates: ["User alice logged in", "User bob logged in", "User carol logged in"] },
    ]);
  });

  test("keeps templates apart when too many words differ", () => {
    const merged = mergeTemplates([row("cache miss for orders", 3), row("cache hit from replica", 2)]);
    expect(merged.map((m) => m.pattern)).toEqual(["cache miss for orders", "cache hit from replica"]);
  });

  test("never merges across services, fields, lengths or first words", () => {
    const merged = mergeTemplates([
      row("job a done", 4),
      row("job b done", 3, { service: "worker" }),
      row("job c done", 2, { field: "errorTemplate" }),
      row("job d done now", 1),
      row("task e done", 1),
    ]);
    expect(merged).toHaveLength(5);
  });

  test("does not merge templates that share only placeholders", () => {
    const merged = mergeTemplates([row("<n> <uuid> x", 2), row("<n> <uuid> y", 1)]);
    expect(merged).toHaveLength(2);
  });

  test("sorts patterns by their merged count", () => {
    const merged = mergeTemplates([row("a b c", 5), row("x y one", 3), row("x y two", 3)]);
    expect(merged.map((m) => [m.pattern, m.count])).toEqual([
      ["x y <*>", 6],
      ["a b c", 5],
    ]);
  });
});

describe("patternFilter", () => {
  test("filters a single template by equality", () => {
    expect(patternFilter({ pattern: "disk <n>% full", field: "errorTemplate", templates: ["disk <n>% full"] })).toEqual({
      key: "$metadata.errorTemplate",
      type: "string",
      operation: "eq",
      value: "disk <n>% full",
    });
  });

  test("filters a merged pattern by an anchored regex", () => {
    const filter = patternFilter({ pattern: "GET /a.b (x) <*> <n>", field: "messageTemplate", templates: ["GET /a.b (x) y <n>", "GET /a.b (x) z <n>"] });
    expect(filter.operation).toBe("regex");
    expect(filter.value).toBe("^GET /a\\.b \\(x\\) \\S+ <n>$");
    const regex = new RegExp(filter.value);
    expect(regex.test("GET /a.b (x) y <n>")).toBe(true);
    expect(regex.test("GET /a.b (x) y z <n>")).toBe(false);
  });
});

describe("key=value words", () => {
  test("keep their key when the values differ", () => {
    const [merged] = mergeTemplates([row("GET /a took <n>ms user=alice", 3), row("GET /a took <n>ms user=bob", 2), row("GET /a took <n>ms user=carol", 1)]);
    expect(merged?.pattern).toBe("GET /a took <n>ms user=<*>");
    expect(merged?.count).toBe(6);
    const filter = patternFilter(merged as MergedPattern);
    expect(filter.value).toBe("^GET /a took <n>ms user=\\S+$");
    expect(new RegExp(filter.value).test("GET /a took <n>ms user=dave")).toBe(true);
    expect(new RegExp(filter.value).test("GET /a took <n>ms team=dave")).toBe(false);
  });
});
