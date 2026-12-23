import { apiFetch, useWorkspaceUrl } from "~/composables/useApi";
import type { Breakdown, BreakdownResult, MetricInfo, MetricSeriesRequest, MetricSeriesResult, ServiceMap, ServicesResult } from "~/utils/services-types";
import { resolveTimeframe, type TimeRange } from "~/utils/telemetry/query";

// A relative range goes as `last`, so the API resolves it against its own clock (and the service map
// caches per minute); an absolute one as from and to.
function windowQuery(range: TimeRange): Record<string, string> {
  return range.kind === "relative" ? { last: String(range.ms) } : { from: String(range.from), to: String(range.to) };
}

export function useServicesApi() {
  const ws = useWorkspaceUrl();
  return {
    list: (range: TimeRange, options: { service?: string; bucketMs?: number } = {}) =>
      apiFetch<ServicesResult>(ws("services"), {
        query: { ...windowQuery(range), ...(options.service ? { service: options.service } : {}), ...(options.bucketMs ? { bucketMs: String(options.bucketMs) } : {}) },
      }),
    breakdown: (range: TimeRange, service: string, by: Breakdown) => apiFetch<BreakdownResult>(ws("services", "/breakdown"), { query: { ...windowQuery(range), service, by } }),
    map: (range: TimeRange, limit?: number) => apiFetch<ServiceMap>(ws("service-map"), { query: { ...windowQuery(range), ...(limit ? { limit: String(limit) } : {}) } }),
    metrics: (range: TimeRange) => apiFetch<{ metrics: MetricInfo[] }>(ws("metrics"), { query: windowQuery(range) }).then((response) => response.metrics),
    metricSeries: (body: Omit<MetricSeriesRequest, "timeframe">, range: TimeRange, now: number) =>
      apiFetch<MetricSeriesResult>(ws("metrics", "/series"), { method: "POST", body: { ...body, timeframe: resolveTimeframe(range, now) } }),
  };
}
