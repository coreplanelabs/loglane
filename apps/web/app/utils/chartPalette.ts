import { splitUnit } from "./units";
// Chart colours and tooltip markup.

export function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

export type GaugeTone = "success" | "warning" | "error" | "info" | "neutral";

// Slot order is the colorblind-safety mechanism, not decoration: this ordering clears the adjacent-pair
// CVD, normal-vision, lightness and chroma gates in both modes against the console surfaces
// (light #FCFCFC, dark #17181A), checked with the dataviz palette validator. Never reorder or splice in
// a hue without re-running it. The dark column is the same hues re-stepped for the dark surface.
export const CHART_COLORS = ["#2a78d6", "#eb6834", "#1baf7a", "#eda100", "#e87ba4", "#008300", "#4a3aa7", "#e34948", "#0891b2", "#a1622a", "#b0398f", "#5b7d0f"];
export const CHART_COLORS_DARK = ["#3987e5", "#d95926", "#199e70", "#c98500", "#d55181", "#008300", "#9085e9", "#e66767", "#17a2bc", "#b07a3e", "#d156ad", "#7ba024"];

export function seriesColor(index: number, mode: "light" | "dark" = "light"): string {
  const palette = mode === "dark" ? CHART_COLORS_DARK : CHART_COLORS;
  return palette[index % palette.length] as string;
}

export const TONE_COLORS: Record<GaugeTone, string> = {
  success: "var(--ui-success)",
  warning: "var(--ui-warning)",
  error: "var(--ui-error)",
  info: "var(--ui-info)",
  neutral: "var(--ui-text-dimmed)",
};

const CURRENCY_UNIT = /^[$\u20ac\u00a3\u00a5]$/;

export function formatChartValue(value: number | null | undefined, unit?: string): string {
  if (value == null || Number.isNaN(value)) return "-";
  const abs = Math.abs(value);
  if (unit === "%") {
    if (abs > 0 && abs < 0.1) return value < 0 ? ">-0.1%" : "<0.1%";
    return `${value.toLocaleString("en-US", { maximumFractionDigits: 1 })}%`;
  }
  if (abs >= 1e6) return formatCompactValue(value, unit);
  const useScientific = abs > 0 && abs < 1e-3;
  const formatted = useScientific ? value.toExponential(2) : value.toLocaleString("en-US", { maximumFractionDigits: 2 });
  if (unit && CURRENCY_UNIT.test(unit)) return value < 0 ? `-${unit}${formatted.slice(1)}` : `${unit}${formatted}`;
  return `${formatted}${unit || ""}`;
}

// The Slack renderer's compact number: 1-2-5 log ticks read as 2k, 500k, 2M rather than 2.00e+6.
export function formatCompactValue(value: number, unit?: string): string {
  const abs = Math.abs(value);
  const trim = (n: number, decimals = 1) => Number(n.toFixed(decimals)).toString();
  const formatted =
    abs >= 1_000_000_000
      ? `${trim(value / 1_000_000_000)}B`
      : abs >= 1_000_000
        ? `${trim(value / 1_000_000)}M`
        : abs >= 1_000
          ? `${trim(value / 1_000)}k`
          : abs >= 100
            ? trim(value, 0)
            : abs >= 1
              ? trim(value, 2)
              : trim(value, 3);
  if (unit && CURRENCY_UNIT.test(unit)) return value < 0 ? `-${unit}${formatted.slice(1)}` : `${unit}${formatted}`;
  return `${formatted}${unit || ""}`;
}

export function niceTicks(min: number, max: number, count = 5): number[] {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return [];
  if (min === max) return [min];
  const span = max - min;
  const rawStep = span / Math.max(1, count - 1);
  const magnitude = 10 ** Math.floor(Math.log10(rawStep));
  const residual = rawStep / magnitude;
  const step = (residual >= Math.SQRT1_2 * 10 ? 10 : residual >= Math.sqrt(10) ? 5 : residual >= Math.SQRT2 ? 2 : 1) * magnitude;
  const ticks: number[] = [];
  for (let tick = Math.ceil(min / step) * step; tick <= max + step * 1e-6; tick += step) ticks.push(Number(tick.toFixed(10)));
  return ticks;
}

const HOVER_TOOLTIP_OFFSET_PX = 12;

export interface HoverTooltipPosition {
  left?: number;
  right?: number;
  top?: number;
  bottom?: number;
}

export function hoverTooltipPosition(x: number, y: number, width: number, height: number): HoverTooltipPosition {
  const horizontal = x > width / 2 ? { right: width - x + HOVER_TOOLTIP_OFFSET_PX } : { left: x + HOVER_TOOLTIP_OFFSET_PX };
  const vertical = y > height / 2 ? { bottom: height - y + HOVER_TOOLTIP_OFFSET_PX } : { top: y + HOVER_TOOLTIP_OFFSET_PX };
  return { ...horizontal, ...vertical };
}

// The first and last labels always show (they name the domain); interior labels are thinned
// so each clears the previous kept label and the last label by the gap.
export function visibleTickIndexes(centers: number[], widths: number[], gap: number): number[] {
  const last = centers.length - 1;
  if (last < 0) return [];
  if (last === 0) return [0];
  const left = (index: number) => (centers[index] ?? 0) - (widths[index] ?? 0) / 2;
  const right = (index: number) => (centers[index] ?? 0) + (widths[index] ?? 0) / 2;
  const kept = [0];
  let lastRight = right(0);
  for (let index = 1; index < last; index++) {
    if (left(index) < lastRight + gap || right(index) > left(last) - gap) continue;
    kept.push(index);
    lastRight = right(index);
  }
  kept.push(last);
  return kept;
}

// Evenly thins a category axis down to the labels that fit across plotWidth. A long timeframe puts
// one category per day on the axis, so keeping every Nth label reads far better than rotating all
// of them into an overlapping smear.
export function thinnedTickIndexes(count: number, plotWidth: number, labelWidth: number, gap = 12): number[] {
  const indexes = Array.from({ length: Math.max(0, count) }, (_, index) => index);
  if (indexes.length === 0) return indexes;
  const fits = Math.max(1, Math.floor(Math.max(0, plotWidth) / Math.max(1, labelWidth + gap)));
  const stride = Math.ceil(indexes.length / fits);
  return stride <= 1 ? indexes : indexes.filter((index) => index % stride === 0);
}

export interface GridCell {
  row: number;
  column: number;
}

// One tab stop per grid: the remembered cell, clamped into the current grid so a
// shrinking dataset never leaves the grid without a focusable cell.
export function heatmapTabIndexes(focused: GridCell, rows: number, columns: number): number[][] {
  const row = Math.min(Math.max(0, focused.row), Math.max(0, rows - 1));
  const column = Math.min(Math.max(0, focused.column), Math.max(0, columns - 1));
  return Array.from({ length: rows }, (_, r) => Array.from({ length: columns }, (_, c) => (r === row && c === column ? 0 : -1)));
}

export interface TooltipRow {
  name: string;
  value: string;
  color?: string;
  /** Another series is hovered: this row fades so the hovered one reads first. */
  dimmed?: boolean;
  /** The hovered series. */
  highlighted?: boolean;
}

// A series faded behind the hovered one. Chart libraries write colours into SVG attributes, so a hex
// colour gets an alpha channel; anything else is mixed with transparent.
export function dimColor(color: string): string {
  return /^#[0-9a-f]{6}$/i.test(color) ? `${color}2e` : `color-mix(in oklab, ${color} 18%, transparent)`;
}

export function chartTooltipText(title: string, rows: TooltipRow[]): string {
  return `${title}: ${rows.map((row) => `${row.name} ${row.value}`).join(", ")}`;
}

// A dimmed detail line under a tooltip row (a band's range, a point's size): every part is
// payload-derived text, so each is escaped before it reaches innerHTML.
export function tooltipDetailHtml(parts: readonly string[]): string {
  if (parts.length === 0) return "";
  return `<div class="text-xs text-(--ui-text-dimmed) text-right">${parts.map((part) => escapeHtml(part)).join(" &middot; ")}</div>`;
}

// A value with its unit in grey, as the Quantity component draws it.
const unitHtml = (value: string) =>
  splitUnit(value)
    .map((part) => (part.unit ? `<span class="text-(--ui-text-dimmed)">${escapeHtml(part.text)}</span>` : escapeHtml(part.text)))
    .join("");

// A trace's hover card on the traces scatter: the time, then what the trace is (its
// entry, coloured by outcome) and the facts to tell it from its neighbours, the trace id whole.
export function traceTooltipHtml(
  title: string,
  point: { name: string; color: string; rows: Array<{ name: string; value: string; mono?: boolean; tone?: string }>; hint?: string },
): string {
  const rows = point.rows
    .map(
      (row) => `
        <div class="grid grid-cols-[5.5rem_minmax(0,1fr)] items-baseline gap-3">
          <span class="text-xs text-(--ui-text-muted)">${escapeHtml(row.name)}</span>
          <span class="text-xs ${row.mono ? "font-mono tabular-nums break-all" : "break-words"}" style="color: ${row.tone ? escapeHtml(row.tone) : "var(--ui-text)"}">${row.mono ? unitHtml(row.value) : escapeHtml(row.value)}</span>
        </div>`,
    )
    .join("");
  return `
    <div class="w-[340px] rounded-lg border border-(--ui-border) shadow-lg pointer-events-none" style="background: color-mix(in srgb, var(--ui-bg) 92%, transparent); backdrop-filter: blur(8px);">
      <div class="rounded-t-lg border-b border-(--ui-border) px-3 py-2 text-xs text-(--ui-text-muted)" style="background: color-mix(in srgb, var(--ui-bg-elevated) 70%, transparent);"><span class="font-medium text-(--ui-text-highlighted)">${escapeHtml(title)}</span> (UTC)</div>
      <div class="flex flex-col gap-1.5 px-3 py-2.5">
        <div class="flex items-center gap-2 pb-0.5">
          <div class="size-2.5 shrink-0 rounded-full" style="background-color: ${escapeHtml(point.color)};"></div>
          <span class="truncate text-sm font-medium text-(--ui-text-highlighted)">${escapeHtml(point.name)}</span>
        </div>
        ${rows}
      </div>
      ${point.hint ? `<div class="border-t border-(--ui-border) px-3 py-1.5 text-[11px] text-(--ui-text-dimmed)">${escapeHtml(point.hint)}</div>` : ""}
    </div>
  `;
}

export function chartTooltipHtml(title: string, rows: TooltipRow[]): string {
  const body = rows
    .map(
      (row) => `
        <div class="flex items-center justify-between gap-2${row.dimmed ? " opacity-35" : ""}">
          <div class="flex items-center gap-1.5 min-w-0 overflow-hidden">
            ${row.color ? `<div class="h-2 w-2 flex-shrink-0 rounded-full" style="background-color: ${escapeHtml(row.color)};"></div>` : ""}
            <span class="text-xs ${row.highlighted ? "text-(--ui-text-highlighted)" : "text-(--ui-text-muted)"} truncate">${escapeHtml(row.name)}</span>
          </div>
          <span class="font-mono text-xs tabular-nums ${row.highlighted ? "text-(--ui-text-highlighted)" : "text-(--ui-text)"} flex-shrink-0">${unitHtml(row.value)}</span>
        </div>`,
    )
    .join("");
  return `
    <div class="max-w-[280px] rounded-lg border border-(--ui-border) space-y-1 pointer-events-none" style="background: color-mix(in srgb, var(--ui-bg) 80%, transparent); backdrop-filter: blur(8px);">
      <div class="text-xs font-semibold rounded-t-lg text-(--ui-text-muted) p-1 px-2" style="background: color-mix(in srgb, var(--ui-bg-elevated) 70%, transparent);">${escapeHtml(title)}</div>
      <div class="flex flex-col gap-0.5 px-2 pb-1">${body}</div>
    </div>
  `;
}
