import { computed, type Ref, watch } from "vue";
import { useTraceSpans } from "./useTraceSpans";
import { useTraceSummary } from "./useTraceSummary";
import type { TelemetryTrace } from "~/utils/telemetry/results";

const PENDING = { traceId: "", traceStartMs: 0, traceEndMs: 0 };

// A trace from a list only covers the list's time range, so a root that started before it is
// missing from its bounds. Find the trace by id first, as the trace page does, and read the spans
// over those bounds. The listed trace stands in only when the lookup succeeds and finds nothing; a
// failed lookup shows as a failure, so a partial trace never passes for a whole one.
//
// `resolved` says the caller already looked the trace up by id (the trace panel opened from a bare id): its
// summary is whole, so the lookup is skipped and only the spans are read.
export function useResolvedTrace(listed: Ref<TelemetryTrace>, options: { resolved?: () => boolean } = {}) {
  const known = () => options.resolved?.() ?? false;
  const summary = useTraceSummary(
    computed(() => (known() ? "" : listed.value.traceId)),
    computed(() => listed.value.traceStartMs),
  );
  const trace = computed(() => {
    if (known()) return listed.value;
    return summary.trace.value ?? (summary.loading.value || summary.failed.value ? null : listed.value);
  });
  const spans = useTraceSpans(computed(() => trace.value ?? PENDING));

  // The spans read again by themselves when the bounds move; when they stay, nothing else would.
  async function refresh() {
    const before = trace.value;
    await summary.reload();
    const after = trace.value;
    if (before && after && before.traceStartMs === after.traceStartMs && before.traceEndMs === after.traceEndMs) await spans.reload();
  }

  // A newer list result for the same trace can reach further; the lookup watches only the id and start.
  // A resolved summary that moves is read again by the spans' own watcher.
  watch([() => listed.value.traceEndMs, () => listed.value.spans], () => {
    if (!known()) void refresh();
  });

  return {
    trace,
    events: spans.events,
    loading: computed(() => (!known() && summary.loading.value) || (trace.value !== null && spans.loading.value)),
    failed: computed(() => (!known() && summary.failed.value) || spans.failed.value),
    truncated: spans.truncated,
    refresh,
  };
}
