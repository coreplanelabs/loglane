import type { WidgetType, WidgetWidth } from "~/utils/api-types";
import type { TimeRange } from "~/utils/telemetry/query";

// A public link as its owner sees it (GET /api/v1/dashboards/:id/shares).
export interface Share {
  id: string;
  dashboardId: string;
  // Null for the whole dashboard; otherwise the one widget the link embeds.
  widgetId: string | null;
  // `/share/<token>`: the link without the origin.
  path: string;
  tokenHint: string;
  createdAt: number;
  createdBy: string | null;
  lastEditedBy?: string | null;
  expiresAt: number | null;
  lastViewedAt: number | null;
}

// What a public link shows (GET /api/public/shares/:token): names and layout, no queries.
export interface PublicWidget {
  id: string;
  title: string;
  type: WidgetType;
  width: WidgetWidth;
}
export interface PublicShare {
  kind: "dashboard" | "widget";
  name: string;
  description: string | null;
  defaultRange: TimeRange | null;
  widgets: PublicWidget[];
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

// A shared page offers presets only; the API refuses more than 30 days.
export const SHARE_RANGE_PRESETS = [
  { label: "Last 15 minutes", value: "15m", ms: 15 * MINUTE },
  { label: "Last hour", value: "1h", ms: HOUR },
  { label: "Last 6 hours", value: "6h", ms: 6 * HOUR },
  { label: "Last 24 hours", value: "24h", ms: DAY },
  { label: "Last 7 days", value: "7d", ms: 7 * DAY },
  { label: "Last 30 days", value: "30d", ms: 30 * DAY },
] as const;
export type ShareRangeValue = (typeof SHARE_RANGE_PRESETS)[number]["value"];

export const REFRESH_OPTIONS = [
  { label: "Disabled", value: 0 },
  { label: "Every 30 seconds", value: 30 },
  { label: "Every minute", value: 60 },
  { label: "Every 5 minutes", value: 300 },
  { label: "Every 15 minutes", value: 900 },
] as const;

export const MIN_REFRESH_SECONDS = 30;
export const MAX_REFRESH_SECONDS = 900;

// The preset closest to a dashboard's default range, so a shared page opens near what the owner chose.
export function presetForRange(range: TimeRange | null): ShareRangeValue {
  if (!range) return "1h";
  const span = range.kind === "relative" ? range.ms : range.to - range.from;
  let best: (typeof SHARE_RANGE_PRESETS)[number] = SHARE_RANGE_PRESETS[1];
  for (const preset of SHARE_RANGE_PRESETS) if (Math.abs(preset.ms - span) < Math.abs(best.ms - span)) best = preset;
  return best.value;
}

const isPreset = (value: unknown): value is ShareRangeValue => SHARE_RANGE_PRESETS.some((preset) => preset.value === value);

export interface EmbedOptions {
  embed: boolean;
  theme: "light" | "dark" | null;
  range: ShareRangeValue | null;
  // 0 is disabled; anything else is between 30 seconds and 15 minutes.
  refresh: number;
}

// Reads `?embed=1&theme=dark&range=24h&refresh=60` leniently: an unknown value is ignored, a refresh
// is clamped into range, so a hand-edited snippet still renders.
export function parseEmbedOptions(query: Record<string, unknown>): EmbedOptions {
  const first = (value: unknown) => (Array.isArray(value) ? value[0] : value);
  const theme = first(query.theme);
  const range = first(query.range);
  const refresh = Number(first(query.refresh));
  return {
    embed: first(query.embed) === "1" || first(query.embed) === "true",
    theme: theme === "light" || theme === "dark" ? theme : null,
    range: isPreset(range) ? range : null,
    refresh: Number.isFinite(refresh) && refresh > 0 ? Math.min(MAX_REFRESH_SECONDS, Math.max(MIN_REFRESH_SECONDS, Math.round(refresh))) : 0,
  };
}

export function shareUrl(origin: string, path: string): string {
  return `${origin.replace(/\/$/, "")}${path}`;
}

export function embedUrl(origin: string, path: string, options: { theme?: "light" | "dark" | null; range?: ShareRangeValue | null; refresh?: number }): string {
  const params = new URLSearchParams({ embed: "1" });
  if (options.theme) params.set("theme", options.theme);
  if (options.range) params.set("range", options.range);
  if (options.refresh) params.set("refresh", String(options.refresh));
  return `${shareUrl(origin, path)}?${params.toString()}`;
}

const escapeAttr = (value: string) => value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

export function iframeSnippet(src: string, options: { width: string; height: number; title: string }): string {
  return `<iframe src="${escapeAttr(src)}" width="${escapeAttr(options.width)}" height="${options.height}" title="${escapeAttr(options.title)}" frameborder="0" loading="lazy" referrerpolicy="no-referrer" style="border:0;background:transparent"></iframe>`;
}

export function shareTokenFromPath(path: string): string {
  return path.replace(/^\/share\//, "");
}

// Expiry choices in the share dialogs; "never" is null.
export const EXPIRY_OPTIONS = [
  { label: "Never expires", value: "never" },
  { label: "Expires in 1 day", value: "1d" },
  { label: "Expires in 7 days", value: "7d" },
  { label: "Expires in 30 days", value: "30d" },
  { label: "Expires in 90 days", value: "90d" },
] as const;
export type ExpiryValue = (typeof EXPIRY_OPTIONS)[number]["value"];

export function expiresAtFor(value: ExpiryValue, now: number): number | null {
  if (value === "never") return null;
  return now + Number.parseInt(value, 10) * DAY;
}
