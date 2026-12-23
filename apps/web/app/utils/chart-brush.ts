// Turning a drag across a chart's plot into a time range.

export interface PlotRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export const MIN_DRAG_PX = 4;
// The shortest range a drag can select: the API and bucketing work in seconds.
export const MIN_ZOOM_MS = 1_000;

// A continuous time axis: `domain` [from, to] spans the plot's width. The pixel positions are clamped to
// the plot, so a drag that runs past its edge stops at the edge.
export function timeRangeFromDrag(x0: number, x1: number, plot: PlotRect, domain: [number, number]): [number, number] | null {
  if (plot.width <= 0 || domain[1] <= domain[0] || Math.abs(x1 - x0) < MIN_DRAG_PX) return null;
  const toTime = (x: number) => domain[0] + ((Math.min(Math.max(x, plot.left), plot.left + plot.width) - plot.left) / plot.width) * (domain[1] - domain[0]);
  const from = Math.round(toTime(Math.min(x0, x1)));
  const to = Math.round(toTime(Math.max(x0, x1)));
  return to - from >= MIN_ZOOM_MS ? [from, to] : null;
}

// Bars over buckets: bar i is centred at i of 0..count-1 across the plot and covers [times[i], times[i] + bucketMs).
// The range takes every bar the drag touches, whole.
export function bucketRangeFromDrag(x0: number, x1: number, plot: PlotRect, times: number[], bucketMs: number): [number, number] | null {
  if (plot.width <= 0 || times.length === 0 || Math.abs(x1 - x0) < MIN_DRAG_PX) return null;
  const last = times.length - 1;
  const toIndex = (x: number) => {
    if (last === 0) return 0;
    const index = Math.round(((x - plot.left) / plot.width) * last);
    return Math.min(Math.max(index, 0), last);
  };
  const first = toIndex(Math.min(x0, x1));
  const end = toIndex(Math.max(x0, x1));
  const from = times[first];
  const endStart = times[end];
  if (from === undefined || endStart === undefined) return null;
  return [from, endStart + bucketMs];
}

export type Spacing = { top?: number; bottom?: number; left?: number; right?: number };

// Where unovis draws the plot inside its container, from what its onRenderComplete reports (margin and
// bleed) and the container's own padding: the x scale runs from margin + padding + bleed on the left to
// the same insets on the right, and likewise on y.
export function plotFromRender(margin: Spacing, bleed: Spacing, width: number, height: number, padding: Spacing = {}): PlotRect {
  const left = (margin.left ?? 0) + (padding.left ?? 0) + (bleed.left ?? 0);
  const top = (margin.top ?? 0) + (padding.top ?? 0) + (bleed.top ?? 0);
  return {
    left,
    top,
    width: Math.max(0, width - (padding.left ?? 0) - (padding.right ?? 0) - (bleed.left ?? 0) - (bleed.right ?? 0)),
    height: Math.max(0, height - (padding.top ?? 0) - (padding.bottom ?? 0) - (bleed.top ?? 0) - (bleed.bottom ?? 0)),
  };
}

export const samePlot = (a: PlotRect, b: PlotRect): boolean => a.left === b.left && a.top === b.top && a.width === b.width && a.height === b.height;

// The point nearest to (x, y) on a scatter plot over the given domains, within `radius` pixels, so a dot a
// few pixels wide is as easy to hover and click as a finger-sized target. Null when none is that close.
export function nearestPoint<T extends { x: number; y: number }>(
  points: T[],
  x: number,
  y: number,
  plot: PlotRect,
  xDomain: [number, number],
  yDomain: [number, number],
  radius: number,
): { point: T; px: number; py: number } | null {
  if (plot.width <= 0 || plot.height <= 0 || xDomain[1] <= xDomain[0] || yDomain[1] <= yDomain[0]) return null;
  let best: { point: T; px: number; py: number } | null = null;
  let bestDistance = radius * radius;
  for (const point of points) {
    const px = plot.left + ((point.x - xDomain[0]) / (xDomain[1] - xDomain[0])) * plot.width;
    const py = plot.top + plot.height - ((point.y - yDomain[0]) / (yDomain[1] - yDomain[0])) * plot.height;
    const distance = (px - x) ** 2 + (py - y) ** 2;
    if (distance <= bestDistance) {
      bestDistance = distance;
      best = { point, px, py };
    }
  }
  return best;
}
