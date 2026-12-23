import { expect, test } from "bun:test";
import { SPAN_PANEL_MAX_WIDTH, SPAN_PANEL_MIN_WIDTH, spanPanelMaxWidth, spanPanelWidth } from "./span-panel-width";

test("a narrower row shrinks the panel, and a wider row gives the preferred width back", () => {
  expect(spanPanelWidth(960, 1440)).toBe(960);
  expect(spanPanelWidth(960, 800)).toBe(468);
  expect(spanPanelWidth(960, 1440)).toBe(960);
});

test("the panel leaves room for the trace and stays inside its fixed bounds", () => {
  expect(spanPanelMaxWidth(1000)).toBe(668);
  expect(spanPanelWidth(100, 1440)).toBe(SPAN_PANEL_MIN_WIDTH);
  expect(spanPanelWidth(2000, 3000)).toBe(SPAN_PANEL_MAX_WIDTH);
  expect(spanPanelWidth(420, 0)).toBe(420);
});
