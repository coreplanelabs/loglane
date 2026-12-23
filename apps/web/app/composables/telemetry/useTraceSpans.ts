import { type Ref, ref, shallowRef, watch } from "vue";
import { useApi } from "../useApi";
import type { TelemetryEvent, TelemetryTrace } from "~/utils/telemetry/results";

const MAX_TRACE_EVENTS = 2000;
// Logs can be stamped a little outside the spans they belong to.
const PADDING_MS = 60_000;

// Every span and log of one trace, read over the trace's bounds. A new summary with wider bounds
// reads again, so a span that arrives late still shows.
export function useTraceSpans(trace: Ref<Pick<TelemetryTrace, "traceId" | "traceStartMs" | "traceEndMs">>) {
  const api = useApi();
  const events = shallowRef<TelemetryEvent[]>([]);
  const loading = ref(true);
  const failed = ref(false);
  const truncated = ref(false);
  let sequence = 0;

  async function load() {
    if (!import.meta.client || !trace.value.traceId) return;
    const run = ++sequence;
    loading.value = true;
    failed.value = false;
    const requestBody = {
      view: "events" as const,
      timeframe: { from: trace.value.traceStartMs - PADDING_MS, to: trace.value.traceEndMs + PADDING_MS },
      parameters: { filters: [{ key: "$metadata.traceId", type: "string" as const, operation: "eq" as const, value: trace.value.traceId }] },
      limit: MAX_TRACE_EVENTS,
    };
    const response = await api.telemetry.query(requestBody).catch(() => null);
    if (run !== sequence) return;
    if (response) {
      events.value = response.events?.events ?? [];
      truncated.value = response.events?.hasMore ?? false;
    } else {
      failed.value = true;
    }
    loading.value = false;
  }

  watch([() => trace.value.traceId, () => trace.value.traceStartMs, () => trace.value.traceEndMs], load, { immediate: true });

  return { events, loading, failed, truncated, reload: load };
}
