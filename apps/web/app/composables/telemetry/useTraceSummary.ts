import { type Ref, ref, shallowRef, watch } from "vue";
import { useApi } from "../useApi";
import type { TelemetryTrace } from "~/utils/telemetry/results";
import { fullTraceWindow, type TraceWindow, traceLookupWindow, widenTraceWindow } from "~/utils/telemetry/trace-waterfall";

const MAX_WIDENINGS = 4;

// The summary of one trace, found by its id: the entry, services, span count, errors and timing the
// trace page shows above its spans. The first read only locates the trace; later reads cover its
// whole extent, so a span that starts long after the link's time still counts. Without its root
// span, the trace gets the full range, since nothing narrower can show that it has ended.
export function useTraceSummary(traceId: Ref<string>, at: Ref<number | null>) {
  const api = useApi();
  const trace = shallowRef<TelemetryTrace | null>(null);
  const loading = ref(true);
  const failed = ref(false);
  let sequence = 0;

  async function read(timeframe: TraceWindow): Promise<TelemetryTrace | null | undefined> {
    const requestBody = {
      view: "traces" as const,
      timeframe,
      parameters: { filters: [{ key: "$metadata.traceId", type: "string" as const, operation: "eq" as const, value: traceId.value }] },
      limit: 1,
    };
    const response = await api.telemetry.query(requestBody).catch(() => null);
    if (!response) return undefined;
    return response.traces?.find((item) => item.traceId === traceId.value) ?? null;
  }

  async function load() {
    if (!import.meta.client || !traceId.value) return;
    const run = ++sequence;
    loading.value = true;
    failed.value = false;
    const now = Date.now();
    let window = traceLookupWindow(at.value, now);
    let found = await read(window);
    for (let step = 0; found; step++) {
      // Only a span has a span name: a log without a parent can carry a transaction name, so it
      // does not show that the root span arrived.
      const next = widenTraceWindow(window, { ...found, rooted: Boolean(found.rootSpanName) }, now);
      if (!next) break;
      // A trace that keeps growing past the cap gets one read over the full range, which is the
      // widest answer one query gives.
      window = step < MAX_WIDENINGS ? next : fullTraceWindow(found, now);
      const wider = await read(window);
      found = wider === undefined ? undefined : (wider ?? found);
      if (step >= MAX_WIDENINGS) break;
    }
    if (run !== sequence) return;
    if (found === undefined) failed.value = true;
    else trace.value = found;
    loading.value = false;
  }

  watch([traceId, at], load, { immediate: true });

  return { trace, loading, failed, reload: load };
}
