export const SPAN_PANEL_MIN_WIDTH = 320;
export const SPAN_PANEL_MAX_WIDTH = 960;
// The diagram or the timeline beside the panel keeps at least this much of the row, gap included.
export const SPAN_PANEL_TRACE_RESERVE = 332;

// The most the panel can take in a row of the given width. Before the row is measured, the width is 0 and only the
// fixed bounds apply.
export function spanPanelMaxWidth(containerWidth: number): number {
  if (containerWidth <= 0) return SPAN_PANEL_MAX_WIDTH;
  return Math.max(SPAN_PANEL_MIN_WIDTH, Math.min(SPAN_PANEL_MAX_WIDTH, containerWidth - SPAN_PANEL_TRACE_RESERVE));
}

// The width the panel shows: the preferred width, held between the bounds for the row as it is now. The preferred
// width stays as it was, so it comes back when the row grows again.
export function spanPanelWidth(preferred: number, containerWidth: number): number {
  return Math.round(Math.max(SPAN_PANEL_MIN_WIDTH, Math.min(spanPanelMaxWidth(containerWidth), preferred)));
}
