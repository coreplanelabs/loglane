import { wantsNewTab } from "~/utils/table-rows";
import { type TraceRef, type TraceTarget, toTraceTarget } from "~/utils/trace-panel";

// The trace shown in the right-hand panel, app-wide: a "View trace" link, a point on the trace scatter or a
// trace id anywhere opens it, and the one panel host in the app layout (TracePanelHost) draws it. A trace
// id is enough: the panel looks the trace up by id, near `at` when the caller knows a time. `list` is what
// it was opened from (the scatter's traces, a table's events), for the panel's back and forward buttons.
export function useTracePanel() {
  const target = useState<TraceTarget | null>("trace-panel", () => null);
  const list = useState<TraceTarget[]>("trace-panel-list", () => []);

  function openTrace(ref: TraceRef, options: { list?: readonly TraceRef[]; spanId?: string | null } = {}) {
    const next = toTraceTarget(ref, options.spanId ?? null);
    const siblings = (options.list ?? []).map((item) => toTraceTarget(item));
    list.value = siblings.some((item) => item.traceId === next.traceId) ? siblings : [next];
    target.value = next;
  }

  // For a link to a trace's page: a plain click opens the panel; cmd, ctrl or shift click (or the middle
  // button) is left to the browser, which opens the full page in a new tab.
  function onTraceLinkClick(event: MouseEvent, ref: TraceRef, options: { list?: readonly TraceRef[]; spanId?: string | null } = {}) {
    event.stopPropagation();
    if (wantsNewTab(event)) return;
    event.preventDefault();
    openTrace(ref, options);
  }

  return {
    target,
    list,
    openTrace,
    onTraceLinkClick,
    close: () => {
      target.value = null;
    },
  };
}
