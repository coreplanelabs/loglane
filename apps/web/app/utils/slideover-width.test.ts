import { expect, test } from "bun:test";
import { SLIDEOVER_GUTTER, slideoverMaxWidth, slideoverWidth } from "./slideover-width";

test("a slide-over keeps a gutter of the page visible and stays within its bounds", () => {
  expect(slideoverMaxWidth(1600, 1200, 400)).toBe(1200);
  expect(slideoverMaxWidth(1000, 1200, 400)).toBe(1000 - SLIDEOVER_GUTTER);
  expect(slideoverMaxWidth(0, 1200, 400)).toBe(1200);
  expect(slideoverWidth(600, 1600, 400, 1200)).toBe(600);
  expect(slideoverWidth(100, 1600, 400, 1200)).toBe(400);
  expect(slideoverWidth(5000, 1600, 400, 1200)).toBe(1200);
});

test("on a window narrower than the minimum the slide-over takes the window", () => {
  expect(slideoverMaxWidth(360, 1200, 400)).toBe(360);
  expect(slideoverWidth(600, 360, 400, 1200)).toBe(360);
  expect(slideoverWidth(200, 420, 400, 1200)).toBe(400);
});
