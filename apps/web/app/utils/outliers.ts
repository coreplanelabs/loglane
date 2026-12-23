import type { OutlierDimension } from "@loglane/telemetry/query";

// What Outliers says in words before its cards: for the fields that differ most, the one value that
// moved most between the baseline and the selection. No model: the shares speak for themselves.

export type NotableDifference = { key: string; value: string; selectionShare: number; baselineShare: number; binned: boolean };

export function notableDifferences(dimensions: OutlierDimension[], count = 3, minimum = 0.2): NotableDifference[] {
  const notes: NotableDifference[] = [];
  for (const dimension of dimensions) {
    if (notes.length >= count || dimension.score < minimum) break;
    // The value that moved most; on a tie (two values trading places) the one the selection has more of,
    // which says what the selection is rather than what it is not.
    const moved = (value: OutlierDimension["values"][number]) => Math.abs(value.selectionShare - value.baselineShare) + (value.selectionShare > value.baselineShare ? 1e-6 : 0);
    const best = dimension.values
      .filter((value) => value.value !== "(other)")
      .reduce<OutlierDimension["values"][number] | null>((top, value) => (!top || moved(value) > moved(top) ? value : top), null);
    if (!best) continue;
    // A span's name and its route often say the same thing: one sentence per value.
    if (notes.some((note) => note.value === best.value)) continue;
    notes.push({ key: dimension.key, value: best.value, selectionShare: best.selectionShare, baselineShare: best.baselineShare, binned: dimension.binned });
  }
  return notes;
}

// The search box matches a field's name or any of its values.
export function searchDimensions(dimensions: OutlierDimension[], search: string): OutlierDimension[] {
  const needle = search.trim().toLowerCase();
  if (!needle) return dimensions;
  return dimensions.filter((dimension) => dimension.key.toLowerCase().includes(needle) || dimension.values.some((value) => value.value.toLowerCase().includes(needle)));
}

type Value = OutlierDimension["values"][number];

// How far a value moved, as a ratio of the larger share to the smaller: "8×", "2.4×", "19×".
function ratio(a: number, b: number): string {
  const r = a / b;
  return `${r < 10 ? r.toFixed(1).replace(/\.0$/, "") : Math.round(r)}×`;
}

// A field card's headline: its most moved value, said in words. "(other)" stands for many values and is never it.
export function dimensionHeadline(dimension: OutlierDimension): string | null {
  const moved = (value: Value) => Math.abs(value.selectionShare - value.baselineShare) + (value.selectionShare > value.baselineShare ? 1e-6 : 0);
  const best = dimension.values.filter((value) => value.value !== "(other)").reduce<Value | null>((top, value) => (!top || moved(value) > moved(top) ? value : top), null);
  if (!best || best.selectionShare === best.baselineShare) return null;
  const name = best.value === "(none)" ? "A missing value" : dimension.binned ? `Values in ${best.value}` : best.value;
  const verb = dimension.binned && best.value !== "(none)" ? "are" : "is";
  const { selectionShare: s, baselineShare: b } = best;
  if (s > b) return b === 0 ? `${name} ${verb} only in the selection` : `${name} ${verb} ${ratio(s, b)} more common in the selection`;
  return s === 0 ? `${name} ${verb} never in the selection` : `${name} ${verb} ${ratio(b, s)} less common in the selection`;
}

// The rows a card draws: the values that moved most first, or a number's bins in value order.
export function dumbbellRows(dimension: OutlierDimension, limit = 6): Value[] {
  if (dimension.binned) return dimension.values.slice(0, limit);
  return [...dimension.values].sort((a, b) => Math.abs(b.selectionShare - b.baselineShare) - Math.abs(a.selectionShare - a.baselineShare)).slice(0, limit);
}

// ---------- the open comparison, in the URL ----------

/** The Outliers comparison open under one of Explorer's charts: the chart's place and what was selected on it. */
export type OpenOutliers = { index: number; selection: { from: number; to: number; key?: string; min?: number; max?: number } };

const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

/** The comparison as one URL-safe word, so a link (or a reload) opens it again. */
export function encodeOutliers(open: OpenOutliers): string {
  const bytes = new TextEncoder().encode(JSON.stringify({ i: open.index, ...open.selection }));
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

/** Reads what encodeOutliers wrote; null for anything else, which leaves the comparison closed. */
export function decodeOutliers(encoded: unknown): OpenOutliers | null {
  if (typeof encoded !== "string" || !encoded || encoded.length > 2000) return null;
  try {
    const binary = atob(encoded.replace(/-/g, "+").replace(/_/g, "/"));
    const raw: unknown = JSON.parse(new TextDecoder().decode(Uint8Array.from(binary, (char) => char.charCodeAt(0))));
    if (typeof raw !== "object" || raw === null) return null;
    const value = raw as Record<string, unknown>;
    if (!Number.isInteger(value.i) || (value.i as number) < 0 || !finite(value.from) || !finite(value.to) || value.from >= value.to) return null;
    const selection: OpenOutliers["selection"] = { from: value.from, to: value.to };
    if (typeof value.key === "string" && value.key) selection.key = value.key;
    if (finite(value.min)) selection.min = value.min;
    if (finite(value.max)) selection.max = value.max;
    return { index: value.i as number, selection };
  } catch {
    return null;
  }
}
