import { describe, expect, test } from "bun:test";
import { bucketRangeFromDrag, nearestPoint, plotFromRender, timeRangeFromDrag } from "./chart-brush";

const plot = { left: 50, top: 8, width: 400, height: 200 };

describe("timeRangeFromDrag", () => {
  test("maps the dragged pixels onto the time domain, either direction", () => {
    expect(timeRangeFromDrag(150, 250, plot, [0, 400_000])).toEqual([100_000, 200_000]);
    expect(timeRangeFromDrag(250, 150, plot, [0, 400_000])).toEqual([100_000, 200_000]);
  });
  test("a drag past the plot stops at its edges", () => {
    expect(timeRangeFromDrag(0, 1000, plot, [0, 400_000])).toEqual([0, 400_000]);
  });
  test("a click or a tiny drag selects nothing", () => {
    expect(timeRangeFromDrag(150, 152, plot, [0, 400_000])).toBeNull();
    expect(timeRangeFromDrag(150, 160, plot, [0, 10])).toBeNull();
    expect(timeRangeFromDrag(150, 250, { ...plot, width: 0 }, [0, 400_000])).toBeNull();
  });
});

describe("bucketRangeFromDrag", () => {
  const times = [0, 60_000, 120_000, 180_000, 240_000];
  test("takes every bar the drag touches, whole", () => {
    // Bars are centred at 50, 150, 250, 350, 450.
    expect(bucketRangeFromDrag(140, 260, plot, times, 60_000)).toEqual([60_000, 180_000]);
    expect(bucketRangeFromDrag(0, 1000, plot, times, 60_000)).toEqual([0, 300_000]);
  });
  test("a click selects nothing", () => {
    expect(bucketRangeFromDrag(140, 141, plot, times, 60_000)).toBeNull();
    expect(bucketRangeFromDrag(140, 260, plot, [], 60_000)).toBeNull();
  });
});

describe("plotFromRender", () => {
  test("insets the plot by the axis margin, the padding and the bleed", () => {
    expect(plotFromRender({ left: 40, top: 0 }, { left: 2, right: 3 }, 500, 200, { top: 8, right: 12 })).toEqual({ left: 42, top: 8, width: 483, height: 192 });
  });
});

describe("nearestPoint", () => {
  const plot = { left: 10, top: 0, width: 100, height: 100 };
  const points = [
    { x: 0, y: 0, id: "a" },
    { x: 50, y: 50, id: "b" },
    { x: 52, y: 50, id: "c" },
  ];
  test("picks the closest point within the radius", () => {
    expect(nearestPoint(points, 62, 48, plot, [0, 100], [0, 100], 16)?.point.id).toBe("c");
    expect(nearestPoint(points, 15, 95, plot, [0, 100], [0, 100], 16)?.point.id).toBe("a");
  });
  test("gives the point's pixel position", () => {
    expect(nearestPoint(points, 60, 50, plot, [0, 100], [0, 100], 16)).toMatchObject({ px: 60, py: 50 });
  });
  test("is null when nothing is close", () => {
    expect(nearestPoint(points, 100, 0, plot, [0, 100], [0, 100], 16)).toBeNull();
  });
});
