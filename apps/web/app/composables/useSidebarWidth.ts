// The main sidebar's width, dragged from its right edge (or set with the arrow keys on the handle). It is kept
// in a cookie rather than localStorage so the server draws the sidebar at the remembered width and the page
// does not jump when it hydrates.
export const SIDEBAR_MIN_WIDTH = 180;
export const SIDEBAR_MAX_WIDTH = 400;
export const SIDEBAR_DEFAULT_WIDTH = 224;

export const clampSidebarWidth = (width: number) => Math.round(Math.min(SIDEBAR_MAX_WIDTH, Math.max(SIDEBAR_MIN_WIDTH, Number.isFinite(width) ? width : SIDEBAR_DEFAULT_WIDTH)));

export function useSidebarWidth() {
  const stored = useCookie<number>("loglane-sidebar-width", { default: () => SIDEBAR_DEFAULT_WIDTH, maxAge: 60 * 60 * 24 * 365, sameSite: "lax" });
  const width = computed(() => clampSidebarWidth(Number(stored.value)));
  const resizing = ref(false);
  let drag: { pointerId: number; x: number; width: number } | null = null;

  function startResize(event: PointerEvent) {
    if (event.button !== 0) return;
    drag = { pointerId: event.pointerId, x: event.clientX, width: width.value };
    resizing.value = true;
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
  }
  // The sidebar sits on the left, so a drag to the right widens it.
  function resize(event: PointerEvent) {
    if (drag?.pointerId !== event.pointerId) return;
    stored.value = clampSidebarWidth(drag.width + event.clientX - drag.x);
  }
  function endResize() {
    drag = null;
    resizing.value = false;
  }
  function resizeWithKeyboard(event: KeyboardEvent) {
    const sizes: Record<string, number> = { ArrowRight: width.value + 16, ArrowLeft: width.value - 16, Home: SIDEBAR_MIN_WIDTH, End: SIDEBAR_MAX_WIDTH };
    const size = sizes[event.key];
    if (size === undefined) return;
    event.preventDefault();
    stored.value = clampSidebarWidth(size);
  }
  // A double click puts it back to the default.
  function reset() {
    stored.value = SIDEBAR_DEFAULT_WIDTH;
  }

  // Collapsed, the sidebar is gone entirely and the top bar offers the button that brings it back. A cookie
  // too, so the server draws the page without it.
  const collapsed = useCookie<boolean>("loglane-sidebar-collapsed", { default: () => false, maxAge: 60 * 60 * 24 * 365, sameSite: "lax" });
  const toggle = () => {
    collapsed.value = !collapsed.value;
  };

  return { width, resizing, startResize, resize, endResize, resizeWithKeyboard, reset, collapsed, toggle };
}
