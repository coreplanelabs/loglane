import { opentelemetry } from "../generated/compiled";
import IResourceMetrics = opentelemetry.proto.metrics.v1.IResourceMetrics;
import IMetric = opentelemetry.proto.metrics.v1.IMetric;
import INumberDataPoint = opentelemetry.proto.metrics.v1.INumberDataPoint;
import IHistogramDataPoint = opentelemetry.proto.metrics.v1.IHistogramDataPoint;
import IExponentialHistogramDataPoint = opentelemetry.proto.metrics.v1.IExponentialHistogramDataPoint;
import ISummaryDataPoint = opentelemetry.proto.metrics.v1.ISummaryDataPoint;
import IKeyValue = opentelemetry.proto.common.v1.IKeyValue;
import type { IngestDataset } from "@loglane/telemetry/models";
import { type Entry, obfuscateBlockedField } from "@loglane/telemetry";
import { exceedsSize, sortableId } from "@loglane/core";
import { flatten } from "flat";
import { attributeOtel } from "./attribution";
import { type Rejected, type UnixNano, attributesToObject, mergeAttributes, scopeAttributes, unixNanoToMs } from "./shared";

const METRIC_TYPE = "metric";

interface DataPoint {
  attributes?: IKeyValue[] | null;
  startTimeUnixNano?: UnixNano;
  timeUnixNano?: UnixNano;
  fields: Record<string, unknown>;
  summary: string;
}

export async function metricsToEntries(dataset: IngestDataset, resourceMetrics?: IResourceMetrics[] | null, rejected: Rejected = { count: 0 }): Promise<Entry[]> {
  if (!resourceMetrics) return [];
  const entries: Entry[] = [];
  for (const resource of resourceMetrics) {
    if (!resource.scopeMetrics) continue;
    for (const scope of resource.scopeMetrics) {
      if (!scope.metrics) continue;
      const inherited = mergeAttributes(scopeAttributes(scope.scope), resource.resource?.attributes);
      for (const metric of scope.metrics) {
        if (typeof metric !== "object") continue;
        for (const point of dataPoints(metric)) {
          // By point, as each becomes an event of its own: a metric with many series is large as a whole.
          if (!metric.name || exceedsSize([point.attributes, point.fields])) rejected.count++;
          else entries.push(dataPointToEntry(metric, point, inherited, dataset));
        }
      }
    }
  }
  return entries;
}

function dataPoints(metric: IMetric): DataPoint[] {
  if (metric.gauge?.dataPoints) return metric.gauge.dataPoints.map((p) => numberPoint(metric, p));
  if (metric.sum?.dataPoints) {
    const { aggregationTemporality, isMonotonic } = metric.sum;
    return metric.sum.dataPoints.map((p) => numberPoint(metric, p, { aggregationTemporality, isMonotonic }));
  }
  if (metric.histogram?.dataPoints) {
    const { aggregationTemporality } = metric.histogram;
    return metric.histogram.dataPoints.map((p) => histogramPoint(metric, p, { aggregationTemporality }));
  }
  if (metric.exponentialHistogram?.dataPoints) {
    const { aggregationTemporality } = metric.exponentialHistogram;
    return metric.exponentialHistogram.dataPoints.map((p) => exponentialHistogramPoint(metric, p, { aggregationTemporality }));
  }
  if (metric.summary?.dataPoints) return metric.summary.dataPoints.map((p) => summaryPoint(metric, p));
  return [];
}

function numberPoint(metric: IMetric, point: INumberDataPoint, extra: Record<string, unknown> = {}): DataPoint {
  const value =
    point.asDouble !== undefined && point.asDouble !== null ? Number(point.asDouble) : point.asInt !== undefined && point.asInt !== null ? Number(point.asInt) : undefined;
  return { ...point, fields: { value, ...defined(extra) }, summary: summarize(metric, [value]) };
}

function histogramPoint(metric: IMetric, point: IHistogramDataPoint, extra: Record<string, unknown>): DataPoint {
  const fields = defined({
    count: numberOrUndefined(point.count),
    sum: point.sum,
    min: point.min,
    max: point.max,
    bucketCounts: point.bucketCounts?.map((c) => Number(c)),
    explicitBounds: point.explicitBounds,
    ...extra,
  });
  return { ...point, fields, summary: summarize(metric, ["count", fields.count, "sum", fields.sum]) };
}

function exponentialHistogramPoint(metric: IMetric, point: IExponentialHistogramDataPoint, extra: Record<string, unknown>): DataPoint {
  const fields = defined({
    count: numberOrUndefined(point.count),
    sum: point.sum,
    min: point.min,
    max: point.max,
    scale: point.scale,
    zeroCount: numberOrUndefined(point.zeroCount),
    ...extra,
  });
  return { ...point, fields, summary: summarize(metric, ["count", fields.count, "sum", fields.sum]) };
}

function summaryPoint(metric: IMetric, point: ISummaryDataPoint): DataPoint {
  const quantiles: Record<string, number> = {};
  for (const q of point.quantileValues ?? []) {
    if (q.quantile !== undefined && q.quantile !== null && q.value !== undefined && q.value !== null) quantiles[`p${Math.round(q.quantile * 100)}`] = q.value;
  }
  const fields = defined({ count: numberOrUndefined(point.count), sum: point.sum, quantiles });
  return { ...point, fields, summary: summarize(metric, ["count", fields.count, "sum", fields.sum]) };
}

function dataPointToEntry(metric: IMetric, point: DataPoint, inherited: IKeyValue[], dataset: IngestDataset): Entry {
  const attributes = attributesToObject(mergeAttributes(inherited, point.attributes));
  const timestamp = unixNanoToMs(point.timeUnixNano) || unixNanoToMs(point.startTimeUnixNano) || Date.now();
  const startTime = unixNanoToMs(point.startTimeUnixNano);
  const source = obfuscateBlockedField(
    flatten({
      ...attributes,
      name: metric.name,
      ...(metric.unit ? { unit: metric.unit } : {}),
      ...(metric.description ? { description: metric.description } : {}),
      ...(startTime !== undefined ? { startTime } : {}),
      ...point.fields,
    }) as { [k: string]: string | number | boolean },
    dataset.settings?.scrub !== false,
  );
  const attribution = attributeOtel(attributes);
  return {
    _dataset: dataset.slug,
    _entrypoint: attribution.entrypoint || attribution.service || "",
    _timestamp: timestamp,
    _source: source,
    _insertId: sortableId("ascending", timestamp),
    _service: attribution.service,
    _provider: attribution.provider,
    _account: attribution.account,
    _region: attribution.region,
    _type: METRIC_TYPE,
    _metricName: metric.name ?? undefined,
    _message: point.summary,
  };
}

function summarize(metric: IMetric, parts: unknown[]): string {
  const unit = metric.unit && metric.unit !== "1" ? metric.unit : undefined;
  return [metric.name, ...parts, unit].filter((v) => v !== undefined && v !== null && v !== "").join(" ");
}

function numberOrUndefined(value: unknown): number | undefined {
  if (value === undefined || value === null) return undefined;
  return Number(value);
}

function defined<T extends Record<string, unknown>>(record: T): T {
  return Object.fromEntries(Object.entries(record).filter(([, v]) => v !== undefined && v !== null)) as T;
}
