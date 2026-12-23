import { describe, expect, test } from "bun:test";
import { cardSketch, HEATMAP_COLUMNS, queryHash, suggestionSeed } from "./card-sketch";
import { DEFAULT_RANGE } from "./query";
import { QUERY_CATALOG } from "./query-catalog";

const all = QUERY_CATALOG.flatMap((service) => service.queries);

describe("card sketches", () => {
  test("a query hashes the same over any time range, and differently from another query", () => {
    const [first, second] = all;
    if (!first || !second) throw new Error("empty catalog");
    const query = first.query(DEFAULT_RANGE);
    expect(queryHash({ ...query, range: { ...query.range, from: 1 } as typeof query.range })).toBe(queryHash(query));
    expect(suggestionSeed(first)).not.toBe(suggestionSeed(second));
  });

  test("the same seed draws the same sketch, another seed a different one", () => {
    expect(cardSketch(42)).toEqual(cardSketch(42));
    expect(cardSketch(42).spikes).not.toEqual(cardSketch(43).spikes);
  });

  test("almost every catalog query gets its own seed", () => {
    const seeds = new Set(all.map(suggestionSeed));
    expect(seeds.size / all.length).toBeGreaterThan(0.95);
  });

  test("every drawing stays inside its frame for any seed", () => {
    for (const suggestion of all.slice(0, 600)) {
      const sketch = cardSketch(suggestionSeed(suggestion));
      for (const bar of sketch.spikes) expect(bar.height > 0 && bar.height <= 1).toBe(true);
      expect(sketch.spikes.filter((bar) => bar.accent)).toHaveLength(4);
      for (const span of sketch.waterfall) expect(span.left + span.width).toBeLessThanOrEqual(100);
      for (const cell of sketch.heatmap) expect(cell.x).toBeLessThan(HEATMAP_COLUMNS);
      for (const bar of sketch.stacked) expect(bar.ok + bar.client + bar.server).toBeLessThanOrEqual(1);
      expect(sketch.ranked[0]).toBe(100);
      expect([...sketch.ranked].sort((a, b) => b - a)).toEqual(sketch.ranked);
    }
  });
});
