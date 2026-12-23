import { expect, test } from "bun:test";
import { pinchZoom } from "./diagram-zoom";

const bounds = { min: 0.2, max: 1.5 };

test("a pinch out zooms in, and the point under the pointer stays where it was", () => {
  const before = { x: 100, y: 50, zoom: 0.5 };
  const point = { x: 400, y: 200 };
  const after = pinchZoom(before, point, { deltaY: -50, deltaMode: 0 }, bounds);
  expect(after.zoom).toBeCloseTo(1);
  const flowX = (point.x - before.x) / before.zoom;
  const flowY = (point.y - before.y) / before.zoom;
  expect(after.x + flowX * after.zoom).toBeCloseTo(point.x);
  expect(after.y + flowY * after.zoom).toBeCloseTo(point.y);
});

test("a pinch in zooms out, and the zoom stays between the bounds", () => {
  expect(pinchZoom({ x: 0, y: 0, zoom: 1 }, { x: 0, y: 0 }, { deltaY: 50, deltaMode: 0 }, bounds).zoom).toBeCloseTo(0.5);
  expect(pinchZoom({ x: 0, y: 0, zoom: 1.4 }, { x: 0, y: 0 }, { deltaY: -500, deltaMode: 0 }, bounds).zoom).toBe(1.5);
  expect(pinchZoom({ x: 0, y: 0, zoom: 0.3 }, { x: 0, y: 0 }, { deltaY: 500, deltaMode: 0 }, bounds).zoom).toBe(0.2);
});

test("a wheel that scrolls by lines takes a larger step than one that scrolls by pixels", () => {
  expect(pinchZoom({ x: 0, y: 0, zoom: 1 }, { x: 0, y: 0 }, { deltaY: -1, deltaMode: 1 }, bounds).zoom).toBeCloseTo(2 ** 0.5);
});
