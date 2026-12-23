import type { CategorySeries } from "./telemetry/results";
import { type ExplorerQuery, resolveTimeframe, sanitizeExplorerQuery, type TimeRange } from "./telemetry/query";

// Sharing one chart: a link that reopens it on /chart, a JSON file of what it draws, and a PNG of its card.
// The pure parts (the link's payload, file names, the JSON's shape) live here with tests; the DOM parts
// (clipboard, downloads, html-to-image) are at the bottom and only run in the browser.

export const CHART_KINDS = ["timeseries", "bars", "scatter"] as const;
export type ChartKind = (typeof CHART_KINDS)[number];

// What a chart link carries. `v` lets a later shape still read old links.
export interface ChartLink {
  v: 1;
  title: string;
  query: ExplorerQuery;
  kind: ChartKind;
  markers: boolean;
}

const MAX_TITLE = 200;

// ---------- base64url ----------

export function toBase64Url(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function fromBase64Url(encoded: string): string {
  const base64 = encoded.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(base64 + "=".repeat((4 - (base64.length % 4)) % 4));
  return new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(binary, (char) => char.charCodeAt(0)));
}

// ---------- the link ----------

// A relative range ("last hour") would show a different window to whoever opens the link later, so a
// shared chart always carries the absolute window it was showing.
export function pinRange(range: TimeRange, now: number): TimeRange {
  if (range.kind === "absolute") return range;
  const { from, to } = resolveTimeframe(range, now);
  return { kind: "absolute", from, to };
}

export function buildChartLink(input: { title?: string; query: ExplorerQuery; kind: ChartKind; markers?: boolean }, now: number): ChartLink {
  return {
    v: 1,
    title: (input.title ?? "").trim().slice(0, MAX_TITLE),
    query: { ...input.query, range: pinRange(input.query.range, now) },
    kind: input.kind,
    markers: input.markers ?? true,
  };
}

export function encodeChartLink(link: ChartLink): string {
  return toBase64Url(JSON.stringify(link));
}

// Links are pasted from chats and can be cut short or edited, so anything that does not read as a chart
// link is null (the page shows an error) rather than a guess.
export function decodeChartLink(encoded: unknown): ChartLink | null {
  if (typeof encoded !== "string" || encoded === "") return null;
  let value: unknown;
  try {
    value = JSON.parse(fromBase64Url(encoded));
  } catch {
    return null;
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (record.v !== 1) return null;
  if (typeof record.query !== "object" || record.query === null) return null;
  const kind = CHART_KINDS.find((candidate) => candidate === record.kind);
  if (!kind) return null;
  return {
    v: 1,
    title: typeof record.title === "string" ? record.title.trim().slice(0, MAX_TITLE) : "",
    query: sanitizeExplorerQuery(record.query),
    kind,
    markers: record.markers !== false,
  };
}

export function chartLinkUrl(origin: string, link: ChartLink): string {
  return `${origin}/chart?c=${encodeChartLink(link)}`;
}

// A chart without a query (Health) links to its page instead. A page that keeps a relative range in the
// URL (`last`) gets it pinned to `from`/`to`, so the link shows the same window.
export function pinnedPageUrl(href: string, now: number): string {
  const url = new URL(href);
  const last = url.searchParams.get("last");
  if (last && /^\d+$/.test(last) && Number(last) > 0) {
    url.searchParams.delete("last");
    url.searchParams.set("from", String(now - Number(last)));
    url.searchParams.set("to", String(now));
  }
  return url.toString();
}

// ---------- files ----------

export function slugify(title: string): string {
  const slug = title
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/, "");
  return slug || "chart";
}

// A filesystem-safe UTC stamp: 2026-12-07T09-30-00Z.
export function fileStamp(at: Date | number): string {
  return new Date(at)
    .toISOString()
    .replace(/\.\d{3}Z$/, "Z")
    .replaceAll(":", "-");
}

// p95-latency-2026-12-07T09-00-00Z-2026-12-07T10-00-00Z.png
export function chartExportFilename(title: string, from: number, to: number, extension: "json" | "png"): string {
  return `${slugify(title)}-${fileStamp(from)}-${fileStamp(to)}.${extension}`;
}

// What the chart draws, one entry per line, bar series or point group.
export type ChartExportPoint = { time?: string; x?: string; value: number | null; traceId?: string };
export type ChartExportSeries = { name: string; points: ChartExportPoint[] };

export interface ChartExportData {
  kind: ChartKind;
  from: number;
  to: number;
  series: ChartExportSeries[];
}

export interface ChartExport {
  title: string;
  kind: ChartKind;
  range: { from: string; to: string };
  query?: ExplorerQuery;
  series: ChartExportSeries[];
}

export function buildChartExport(title: string, data: ChartExportData, query?: ExplorerQuery): ChartExport {
  return {
    title,
    kind: data.kind,
    range: { from: new Date(data.from).toISOString(), to: new Date(data.to).toISOString() },
    ...(query ? { query } : {}),
    series: data.series,
  };
}

const iso = (ms: number) => new Date(ms).toISOString();

// Lines: each named line with its value at every bucket the chart draws.
export function lineExportSeries(names: string[], rows: Array<{ time: number; values: Array<number | undefined> }>): ChartExportSeries[] {
  return names.map((name, index) => ({ name, points: rows.map((row) => ({ time: iso(row.time), value: row.values[index] ?? null })) }));
}

// Bars: each series with its value per category, and the bucket's start time when the bars are buckets.
export function barExportSeries(series: CategorySeries[], categories: string[], times?: number[]): ChartExportSeries[] {
  const withTimes = times && times.length === categories.length;
  return series.map((s) => ({
    name: s.name,
    points: categories.map((x, index) => {
      const time = withTimes ? times[index] : undefined;
      return { x, ...(time !== undefined ? { time: iso(time) } : {}), value: s.data.find((point) => point.x === x)?.y ?? 0 };
    }),
  }));
}

// Scatter: successful and failed traces, each point a trace's start and duration (ms).
export function scatterExportSeries(points: Array<{ x: number; y: number; failed: boolean; traceId: string }>): ChartExportSeries[] {
  const group = (failed: boolean) => points.filter((point) => point.failed === failed).map((point) => ({ time: iso(point.x), value: point.y, traceId: point.traceId }));
  return [
    { name: "Success", points: group(false) },
    { name: "Failure", points: group(true) },
  ];
}

// ---------- browser ----------

export function downloadHref(href: string, filename: string): void {
  const link = document.createElement("a");
  link.href = href;
  link.download = filename;
  link.click();
}

export function downloadJson(payload: unknown, filename: string): void {
  const url = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" }));
  downloadHref(url, filename);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// The first opaque background behind an element, falling back to the theme's --ui-bg: a card on a
// transparent background would otherwise export with a see-through (or black) backdrop in dark mode.
export function themeBackground(element: Element): string {
  for (let node: Element | null = element; node; node = node.parentElement) {
    const color = getComputedStyle(node).backgroundColor;
    if (color && color !== "transparent" && !/rgba\(.*,\s*0\)$/.test(color)) return color;
  }
  return getComputedStyle(document.documentElement).getPropertyValue("--ui-bg").trim() || "#ffffff";
}

// Renders an element as a PNG on the theme's background. Elements marked `data-export-ignore` (the
// card's own buttons) are left out.
export async function downloadElementPng(element: HTMLElement, filename: string): Promise<void> {
  const { toPng } = await import("html-to-image");
  const dataUrl = await toPng(element, {
    backgroundColor: themeBackground(element),
    pixelRatio: 2,
    filter: (node) => !(node instanceof HTMLElement && "exportIgnore" in node.dataset),
  });
  downloadHref(dataUrl, filename);
}
