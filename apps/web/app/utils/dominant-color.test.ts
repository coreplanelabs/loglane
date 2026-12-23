import { expect, test } from "bun:test";
import { dominantColor } from "./dominant-color";

const pixels = (...groups: Array<[number, number[]]>) => groups.flatMap(([count, rgba]) => Array.from({ length: count }, () => rgba).flat());

test("the hue that covers most of the image wins", () => {
  expect(dominantColor(pixels([10, [0, 172, 215, 255]], [4, [255, 80, 0, 255]]))).toBe("#00acd7");
});

test("white glyphs, black outlines and transparent pixels do not count", () => {
  expect(dominantColor(pixels([50, [255, 255, 255, 255]], [50, [0, 0, 0, 255]], [50, [255, 0, 0, 0]], [3, [51, 103, 145, 255]]))).toBe("#336791");
});

test("an image in greys has no colour", () => {
  expect(dominantColor(pixels([20, [20, 20, 20, 255]], [5, [255, 255, 255, 255]]))).toBeNull();
  expect(dominantColor([])).toBeNull();
});
