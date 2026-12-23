import type { HeatmapResult, OutlierSelection } from "@loglane/telemetry/query";

// The geometry of a heatmap: time buckets across, value bins up, and the box a drag selects, snapped to
// whole cells. The box becomes an outliers selection: its time span and its key's value range.

// `time`: a band over the whole value axis, dragged along the time axis: it selects a time span only.
export type HeatmapBox = { bucket0: number; bucket1: number; bin0: number; bin1: number; time?: boolean };

export const binWidth = (heatmap: HeatmapResult) => (heatmap.max > heatmap.min ? (heatmap.max - heatmap.min) / heatmap.bins : 1);

export function binRange(heatmap: HeatmapResult, bin: number): [number, number] {
  const width = binWidth(heatmap);
  return [heatmap.min + bin * width, heatmap.min + (bin + 1) * width];
}

export const bucketIndex = (heatmap: HeatmapResult, bucketMs: number) => Math.round((bucketMs - heatmap.startMs) / heatmap.grainMs);

export const maxCellCount = (heatmap: HeatmapResult) => heatmap.cells.reduce((max, cell) => Math.max(max, cell.count), 0);

// A cell's strength from 0 to 1, on a log scale so a few slow events still show beside thousands of fast ones.
export function cellIntensity(count: number, max: number): number {
  if (count <= 0 || max <= 0) return 0;
  return Math.log1p(count) / Math.log1p(max);
}

// The cell under a point of the plot (0..1 across, 0..1 down), clamped to the grid.
export function cellAt(heatmap: HeatmapResult, x: number, y: number): { bucket: number; bin: number } {
  const bucket = Math.min(heatmap.buckets - 1, Math.max(0, Math.floor(x * heatmap.buckets)));
  const bin = Math.min(heatmap.bins - 1, Math.max(0, Math.floor((1 - y) * heatmap.bins)));
  return { bucket, bin };
}

export function boxBetween(a: { bucket: number; bin: number }, b: { bucket: number; bin: number }): HeatmapBox {
  return { bucket0: Math.min(a.bucket, b.bucket), bucket1: Math.max(a.bucket, b.bucket), bin0: Math.min(a.bin, b.bin), bin1: Math.max(a.bin, b.bin) };
}

export function timeBand(heatmap: HeatmapResult, a: number, b: number): HeatmapBox {
  return { bucket0: Math.min(a, b), bucket1: Math.max(a, b), bin0: 0, bin1: heatmap.bins - 1, time: true };
}

// The corner opposite a grabbed one: dragging a corner handle resizes the box from it.
export function oppositeCorner(box: HeatmapBox, corner: "tl" | "tr" | "bl" | "br"): { bucket: number; bin: number } {
  return {
    bucket: corner === "tl" || corner === "bl" ? box.bucket1 : box.bucket0,
    bin: corner === "tl" || corner === "tr" ? box.bin0 : box.bin1,
  };
}

// The bins the hover card lists: the hovered one and its neighbours, highest first.
export function nearbyBins(heatmap: HeatmapResult, bin: number, around = 2): number[] {
  const top = Math.min(heatmap.bins - 1, Math.max(bin + around, Math.min(heatmap.bins - 1, around * 2)));
  const bottom = Math.max(0, top - around * 2);
  const bins: number[] = [];
  for (let current = top; current >= bottom; current--) bins.push(current);
  return bins;
}

// The box as an outliers selection. The edges of the grid are the heatmap's exact minimum and maximum,
// so the box's first and last bins hold every value they drew.
export function boxSelection(heatmap: HeatmapResult, box: HeatmapBox, key: string): OutlierSelection {
  const from = heatmap.startMs + box.bucket0 * heatmap.grainMs;
  const to = heatmap.startMs + (box.bucket1 + 1) * heatmap.grainMs;
  if (box.time) return { from, to };
  const min = box.bin0 === 0 ? heatmap.min : binRange(heatmap, box.bin0)[0];
  const max = box.bin1 === heatmap.bins - 1 ? heatmap.max : binRange(heatmap, box.bin1)[1];
  return { from, to, key, min, max };
}

// The box a selection was made from, snapped to whole cells: what boxSelection gave, read back (a link or a
// reload opens a comparison, and its box is drawn again). A selection without a key is a time band. Null when
// it falls outside this heatmap's grid.
export function selectionBox(heatmap: HeatmapResult, selection: OutlierSelection): HeatmapBox | null {
  const clamp = (value: number, top: number) => Math.min(top, Math.max(0, value));
  // A hair of slack, so an edge that boxSelection put exactly on a cell boundary stays on it.
  const epsilon = 1e-9;
  const first = Math.floor((selection.from - heatmap.startMs) / heatmap.grainMs + epsilon);
  const last = Math.ceil((selection.to - heatmap.startMs) / heatmap.grainMs - epsilon) - 1;
  if (last < 0 || first > heatmap.buckets - 1 || last < first) return null;
  const bucket0 = clamp(first, heatmap.buckets - 1);
  const bucket1 = clamp(last, heatmap.buckets - 1);
  if (!selection.key || selection.min === undefined || selection.max === undefined) return timeBand(heatmap, bucket0, bucket1);
  const width = binWidth(heatmap);
  const low = selection.min <= heatmap.min ? 0 : Math.floor((selection.min - heatmap.min) / width + epsilon);
  const high = selection.max >= heatmap.max ? heatmap.bins - 1 : Math.ceil((selection.max - heatmap.min) / width - epsilon) - 1;
  if (high < 0 || low > heatmap.bins - 1 || high < low) return null;
  return { bucket0, bucket1, bin0: clamp(low, heatmap.bins - 1), bin1: clamp(high, heatmap.bins - 1) };
}

export function boxCount(heatmap: HeatmapResult, box: HeatmapBox): number {
  return heatmap.cells.reduce((sum, cell) => {
    const bucket = bucketIndex(heatmap, cell.bucketMs);
    return bucket >= box.bucket0 && bucket <= box.bucket1 && cell.bin >= box.bin0 && cell.bin <= box.bin1 ? sum + cell.count : sum;
  }, 0);
}

// About `target` round values for the value axis, within the range.
export function valueTicks(min: number, max: number, target = 4): number[] {
  if (!(max > min)) return [min];
  const raw = (max - min) / target;
  const magnitude = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * magnitude).find((candidate) => candidate >= raw) ?? raw;
  const ticks: number[] = [];
  for (let tick = Math.ceil(min / step) * step; tick <= max + step * 1e-9; tick += step) ticks.push(Number(tick.toPrecision(12)));
  return ticks;
}
