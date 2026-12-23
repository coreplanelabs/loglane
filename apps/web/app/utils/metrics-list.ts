import { ChartColumnIcon, ChartColumnStackedIcon, CircleHelpIcon, GaugeIcon, ListOrderedIcon, SigmaIcon, TrendingUpIcon } from "~/utils/icons";
import type { MetricInfo, MetricType } from "~/utils/services-types";

// How the metrics list names a metric's type in its badge: short enough for a narrow rail, and a monotonic sum
// reads as the counter it is.
const SHORT_TYPES: Record<MetricType, string> = {
  gauge: "Gauge",
  sum: "Sum",
  histogram: "Histogram",
  exponential_histogram: "Exp. histogram",
  summary: "Summary",
  unknown: "Unknown",
};

export function metricTypeBadge(metric: Pick<MetricInfo, "type" | "monotonic">): string {
  if (metric.type === "sum" && metric.monotonic) return "Counter";
  return SHORT_TYPES[metric.type];
}

// The type a filter and the badge agree on: a counter is its own value, so "Counter" filters on monotonic sums.
export function metricTypeKey(metric: Pick<MetricInfo, "type" | "monotonic">): string {
  return metric.type === "sum" && metric.monotonic ? "counter" : metric.type;
}

export const METRIC_TYPE_KEY_LABELS: Record<string, string> = {
  gauge: "Gauge",
  counter: "Counter",
  sum: "Sum (non-monotonic)",
  histogram: "Histogram",
  exponential_histogram: "Exponential histogram",
  summary: "Summary",
  unknown: "Unknown",
};

// Points in the list: exact under ten thousand, compact above, so the column stays narrow.
export function formatPoints(points: number): string {
  return new Intl.NumberFormat("en-US", { notation: points >= 10_000 ? "compact" : "standard", maximumFractionDigits: 1 }).format(points);
}

// A metric's type as an icon in the list, with its name and a plain explanation in the tooltip.
export const METRIC_TYPE_ICONS: Record<string, string> = {
  gauge: GaugeIcon,
  counter: TrendingUpIcon,
  sum: SigmaIcon,
  histogram: ChartColumnIcon,
  exponential_histogram: ChartColumnStackedIcon,
  summary: ListOrderedIcon,
  unknown: CircleHelpIcon,
};

export const METRIC_TYPE_EXPLANATIONS: Record<string, string> = {
  gauge: "A value read at a moment, like memory in use or queue length. It goes up and down; charts show its value over time.",
  counter: "A total that only goes up, like requests served. Its rate (per second or per minute) is usually what you want to chart.",
  sum: "A total that can go up and down, like items in a cart or open connections, reported as a running sum.",
  histogram: "A distribution of measurements, like request durations, counted into fixed buckets. Chart it as percentiles (p50, p90, p99).",
  exponential_histogram: "A distribution of measurements counted into buckets that grow exponentially, so it stays precise across a wide range of values.",
  summary: "Pre-computed quantiles and a count and sum, worked out by the sender. The quantiles cannot be combined across series.",
  unknown: "A metric whose type Loglane could not tell from the data it received.",
};
