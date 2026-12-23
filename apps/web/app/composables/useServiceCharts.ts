import { useServicesApi } from "~/composables/api/services";
import { useMarkers } from "~/composables/useMarkers";
import { getApiError } from "~/utils/api-types";
import { markersForService } from "~/utils/markers-types";
import { pointChart, serviceQuery, type ServiceSummary } from "~/utils/services-types";
import { bucketWidthFor, resolveTimeframe, type TimeRange } from "~/utils/telemetry/query";

// One service's summary over a range and the three charts drawn from it (requests per second, error rate,
// p90 latency), each with the explorer query behind it for the chart's share menu, plus the markers those
// charts show. The service page and the service map's side panel both draw these, so they come from here.
// The caller decides when to load (on mount, when the range or service changes).
export function useServiceCharts(name: MaybeRefOrGetter<string | null>, range: MaybeRefOrGetter<TimeRange>) {
  const servicesApi = useServicesApi();
  // undefined while the first load runs, null when the service has no spans in the range.
  const summary = ref<ServiceSummary | null | undefined>(undefined);
  const error = ref<string | null>(null);
  let runId = 0;

  async function load(): Promise<void> {
    const service = toValue(name);
    const id = ++runId;
    if (!service) {
      summary.value = null;
      return;
    }
    const window = toValue(range);
    const { from, to } = resolveTimeframe(window, Date.now());
    try {
      const result = await servicesApi.list(window, { service, bucketMs: bucketWidthFor(to - from, undefined) });
      if (id !== runId) return;
      summary.value = result.services[0] ?? null;
      error.value = null;
    } catch (cause) {
      if (id === runId) error.value = getApiError("Loglane could not load the service.", cause).message;
    }
  }

  // Forget the last service's numbers, so a newly picked one shows skeletons rather than stale charts.
  function reset(): void {
    runId++;
    summary.value = undefined;
    error.value = null;
  }

  // The charts' markers: the service's own, and those that name no service.
  const { markers: rangeMarkers } = useMarkers(() => resolveTimeframe(toValue(range), Date.now()));
  const markers = computed(() => {
    const service = toValue(name);
    return service ? markersForService(rangeMarkers.value, service) : [];
  });

  const basis = computed(() => summary.value?.basis ?? "entry");
  const points = computed(() => summary.value?.series ?? []);
  const bucketSeconds = computed(() => {
    const [a, b] = points.value;
    return a && b ? (b.time - a.time) / 1000 : 60;
  });

  const charts = computed(() => {
    const service = toValue(name) ?? "";
    const window = toValue(range);
    return [
      {
        key: "requests",
        title: "RPS",
        yLabel: "Requests / s",
        data: pointChart(points.value, "RPS", (point) => point.requests / bucketSeconds.value),
        query: serviceQuery(service, basis.value, "requests", window),
      },
      {
        key: "errors",
        title: "Error rate (%)",
        yLabel: "Error rate (%)",
        data: pointChart(points.value, "Error rate (%)", (point) => (point.requests > 0 ? (point.errors / point.requests) * 100 : 0)),
        query: serviceQuery(service, basis.value, "errors", window),
      },
      {
        key: "p90",
        title: "p90 latency (ms)",
        yLabel: "p90 latency (ms)",
        data: pointChart(points.value, "p90 (ms)", (point) => point.p90),
        query: serviceQuery(service, basis.value, "p90", window),
      },
    ];
  });

  return { summary, error, basis, charts, markers, load, reset };
}
