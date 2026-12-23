import { expect, test } from "bun:test";
import type { HeatmapResult } from "@loglane/telemetry/query";
import { binRange, boxBetween, boxCount, boxSelection, cellAt, cellIntensity, nearbyBins, oppositeCorner, selectionBox, timeBand, valueTicks } from "./heatmap";

const heatmap: HeatmapResult = {
  min: 0,
  max: 100,
  bins: 10,
  startMs: 1_000_000,
  grainMs: 60_000,
  buckets: 5,
  count: 6,
  cells: [
    { bucketMs: 1_000_000, bin: 0, count: 3 },
    { bucketMs: 1_060_000, bin: 9, count: 2 },
    { bucketMs: 1_120_000, bin: 5, count: 1 },
  ],
};

test("a bin spans its share of the range", () => {
  expect(binRange(heatmap, 0)).toEqual([0, 10]);
  expect(binRange(heatmap, 9)).toEqual([90, 100]);
});

test("a point of the plot maps to a cell, clamped", () => {
  expect(cellAt(heatmap, 0, 1)).toEqual({ bucket: 0, bin: 0 });
  expect(cellAt(heatmap, 0.99, 0)).toEqual({ bucket: 4, bin: 9 });
  expect(cellAt(heatmap, 1.5, -1)).toEqual({ bucket: 4, bin: 9 });
});

test("a box selects its time span and value range, the edges exactly", () => {
  const box = boxBetween({ bucket: 2, bin: 9 }, { bucket: 1, bin: 5 });
  expect(box).toEqual({ bucket0: 1, bucket1: 2, bin0: 5, bin1: 9 });
  expect(boxSelection(heatmap, box, "$metadata.duration")).toEqual({ from: 1_060_000, to: 1_180_000, key: "$metadata.duration", min: 50, max: 100 });
  expect(boxCount(heatmap, box)).toBe(3);
  expect(boxSelection(heatmap, boxBetween({ bucket: 0, bin: 0 }, { bucket: 0, bin: 2 }), "k")).toMatchObject({ min: 0, max: 30 });
});

test("intensity is logarithmic", () => {
  expect(cellIntensity(0, 10)).toBe(0);
  expect(cellIntensity(10, 10)).toBe(1);
  expect(cellIntensity(1, 1000)).toBeGreaterThan(0.09);
});

test("value ticks are round", () => {
  expect(valueTicks(0, 100)).toEqual([0, 25, 50, 75, 100]);
  expect(valueTicks(0, 870)).toEqual([0, 250, 500, 750]);
});

test("a time band selects a span only, over every bin", () => {
  const band = timeBand(heatmap, 3, 1);
  expect(band).toEqual({ bucket0: 1, bucket1: 3, bin0: 0, bin1: 9, time: true });
  expect(boxSelection(heatmap, band, "k")).toEqual({ from: 1_060_000, to: 1_240_000 });
  expect(boxCount(heatmap, band)).toBe(3);
});

test("a corner handle resizes from the opposite corner", () => {
  const box = { bucket0: 1, bucket1: 3, bin0: 2, bin1: 6 };
  expect(oppositeCorner(box, "tl")).toEqual({ bucket: 3, bin: 2 });
  expect(oppositeCorner(box, "br")).toEqual({ bucket: 1, bin: 6 });
});

test("the hover card lists the hovered bin and its neighbours, clamped", () => {
  expect(nearbyBins(heatmap, 5)).toEqual([7, 6, 5, 4, 3]);
  expect(nearbyBins(heatmap, 0)).toEqual([4, 3, 2, 1, 0]);
  expect(nearbyBins(heatmap, 9)).toEqual([9, 8, 7, 6, 5]);
});

test("a selection reads back as the box it came from", () => {
  const boxes = [
    { bucket0: 1, bucket1: 2, bin0: 0, bin1: 1 },
    { bucket0: 0, bucket1: 0, bin0: 2, bin1: heatmap.bins - 1 },
    { bucket0: 2, bucket1: heatmap.buckets - 1, bin0: 1, bin1: 1 },
  ];
  for (const box of boxes) expect(selectionBox(heatmap, boxSelection(heatmap, box, "duration"))).toEqual(box);
  const band = timeBand(heatmap, 1, 2);
  expect(selectionBox(heatmap, boxSelection(heatmap, band, "duration"))).toEqual(band);
  // Outside the grid: nothing to draw.
  expect(selectionBox(heatmap, { from: heatmap.startMs - 10 * heatmap.grainMs, to: heatmap.startMs - heatmap.grainMs })).toBeNull();
});
