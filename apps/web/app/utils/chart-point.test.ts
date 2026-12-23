import { describe, expect, test } from "bun:test";
import { grainLabel, lineUnderPointer, nearestTimeIndex, nearestValueIndex, pointQuery, stackedSegmentIndex, valueAtY, zoomWindow } from "./chart-point";
import { defaultExplorerQuery, type ExplorerQuery } from "./telemetry/query";

const plot = { left: 50, top: 10, width: 100, height: 200 };

describe("chart point", () => {
  test("finds the bucket under the click", () => {
    const times = [0, 60_000, 120_000, 180_000];
    expect(nearestTimeIndex(50, plot, [0, 180_000], times)).toBe(0);
    expect(nearestTimeIndex(120, plot, [0, 180_000], times)).toBe(2);
    expect(nearestTimeIndex(150, plot, [0, 180_000], times)).toBe(3);
    expect(nearestTimeIndex(10, plot, [0, 180_000], [])).toBe(-1);
  });

  test("reads the value under the click and the nearest line", () => {
    expect(valueAtY(10, plot, [0, 100])).toBe(100);
    expect(valueAtY(110, plot, [0, 100])).toBe(50);
    expect(nearestValueIndex([10, 48, 90, undefined], 50)).toBe(1);
    expect(nearestValueIndex([undefined], 50)).toBe(-1);
  });

  test("finds the stacked segment a value falls in", () => {
    expect(stackedSegmentIndex([10, 20, 5], 4)).toBe(0);
    expect(stackedSegmentIndex([10, 20, 5], 25)).toBe(1);
    expect(stackedSegmentIndex([10, 20, 5], 99)).toBe(2);
  });

  test("narrows the chart's query to the bucket and the clicked group", () => {
    const query: ExplorerQuery = {
      ...defaultExplorerQuery(),
      filters: [{ key: "$metadata.type", type: "string", operation: "eq", value: "span" }],
      groupBys: [
        { type: "string", value: "$metadata.service" },
        { type: "string", value: "$span.route" },
      ],
    };
    const events = pointQuery(
      query,
      {
        time: 60_000,
        grainMs: 60_000,
        groups: [
          { key: "$metadata.service", value: "api" },
          { key: "$span.route", value: null as never },
          { key: "calculation", value: "count" },
        ],
      },
      "events",
    );
    expect(events.view).toBe("events");
    expect(events.range).toEqual({ kind: "absolute", from: 60_000, to: 120_000 });
    expect(events.groupBys).toEqual([]);
    expect(events.filters).toEqual([
      { key: "$metadata.type", type: "string", operation: "eq", value: "span" },
      { key: "$metadata.service", type: "string", operation: "eq", value: "api" },
      { key: "$span.route", type: "string", operation: "is_null" },
    ]);
  });

  test("leaves the group out under match-any filters", () => {
    const query: ExplorerQuery = {
      ...defaultExplorerQuery(),
      filterCombination: "or",
      filters: [
        { key: "a", type: "string", operation: "eq", value: "1" },
        { key: "b", type: "string", operation: "eq", value: "2" },
      ],
      groupBys: [{ type: "string", value: "$metadata.service" }],
    };
    const events = pointQuery(query, { time: 0, grainMs: 1000, groups: [{ key: "$metadata.service", value: "api" }] }, "events");
    expect(events.filters).toHaveLength(2);
    expect(events.filterCombination).toBe("or");
  });

  test("zooms to a dozen buckets around the click, inside the chart", () => {
    expect(zoomWindow(600_000, 60_000, [0, 3_600_000])).toEqual([270_000, 990_000]);
    expect(zoomWindow(0, 60_000, [0, 3_600_000])).toEqual([0, 720_000]);
    expect(zoomWindow(3_540_000, 60_000, [0, 3_600_000])).toEqual([2_880_000, 3_600_000]);
    // A short chart zooms to a quarter of itself.
    expect(zoomWindow(0, 60_000, [0, 240_000])).toEqual([0, 60_000]);
  });

  test("names the bucket width", () => {
    expect(grainLabel(60_000)).toBe("1 min");
    expect(grainLabel(30_000)).toBe("30 sec");
    expect(grainLabel(7_200_000)).toBe("2 hr");
    expect(grainLabel(86_400_000)).toBe("1 day");
  });
});

describe("the line under the pointer", () => {
  // A 100×100 plot over times 0..10 and values 0..10: one pixel per tenth.
  const plot = { left: 0, top: 0, width: 100, height: 100 };
  const times = [0, 5, 10];
  const flat = [5, 5, 5]; // y = 50 all along
  const spike = [0, 10, 0]; // up to the top at x = 50, back down
  const under = (x: number, y: number) => lineUnderPointer(x, y, plot, [0, 10], [0, 10], times, [flat, spike]);

  test("on a line, or within a few pixels of it", () => {
    expect(under(20, 50)).toBe(0);
    expect(under(20, 53)).toBe(0);
    // The spike's steep side, at a height no bucket's value sits at.
    expect(under(25, 50.5)).toBe(1);
    expect(under(50, 1)).toBe(1);
  });

  test("off every line, nothing", () => {
    expect(under(20, 80)).toBe(-1);
    expect(under(80, 20)).toBe(-1);
  });
});
