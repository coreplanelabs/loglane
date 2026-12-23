import { useElementSize, useLocalStorage } from "@vueuse/core";
import { SPAN_PANEL_MIN_WIDTH, SPAN_PANEL_TRACE_RESERVE, spanPanelMaxWidth, spanPanelWidth } from "~/utils/telemetry/span-panel-width";

// A side panel on the right of a row, resized by dragging its left edge (or with the arrow keys on the
// handle). The width is remembered per `storageKey` and held between the panel's bounds for the row, so
// the content beside it always keeps its reserve.
export function useResizablePanel(storageKey: string, defaultWidth = 420) {
  const panel = ref<HTMLElement | null>(null);
  const { width: rowWidth } = useElementSize(() => panel.value?.parentElement);
  const maxWidth = computed(() => spanPanelMaxWidth(rowWidth.value));
  const preferredWidth = useLocalStorage(storageKey, defaultWidth);
  const width = computed(() => spanPanelWidth(preferredWidth.value, rowWidth.value));
  // Before the row is measured, and in a row too narrow for the reserve, CSS keeps half of the row for the content.
  const style = computed(() => ({ width: `${width.value}px`, maxWidth: `max(50%, calc(100% - ${SPAN_PANEL_TRACE_RESERVE}px))` }));
  const resizing = ref(false);
  let drag: { pointerId: number; x: number; width: number } | null = null;

  function startResize(event: PointerEvent) {
    if (event.button !== 0) return;
    drag = { pointerId: event.pointerId, x: event.clientX, width: width.value };
    resizing.value = true;
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
  }

  // The panel sits on the right, so a drag to the left widens it.
  function resize(event: PointerEvent) {
    if (drag?.pointerId !== event.pointerId) return;
    preferredWidth.value = spanPanelWidth(drag.width - (event.clientX - drag.x), rowWidth.value);
  }

  function endResize() {
    drag = null;
    resizing.value = false;
  }

  function resizeWithKeyboard(event: KeyboardEvent) {
    const sizes: Record<string, number> = { ArrowLeft: width.value + 24, ArrowRight: width.value - 24, Home: SPAN_PANEL_MIN_WIDTH, End: maxWidth.value };
    const size = sizes[event.key];
    if (size === undefined) return;
    event.preventDefault();
    preferredWidth.value = spanPanelWidth(size, rowWidth.value);
  }

  return { panel, width, minWidth: SPAN_PANEL_MIN_WIDTH, maxWidth, style, resizing, startResize, resize, endResize, resizeWithKeyboard };
}
