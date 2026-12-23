// The width of a resizable slide-over on the right of the window. It keeps a gutter of the page visible on
// its left, so the overlay underneath can still be clicked to close it, and it never gets narrower than
// its minimum unless the window itself is narrower.
export const SLIDEOVER_GUTTER = 48;
export const SLIDEOVER_KEYBOARD_STEP = 32;

export function slideoverMaxWidth(viewportWidth: number, maxWidth: number, minWidth: number): number {
  if (viewportWidth <= 0) return maxWidth;
  const room = viewportWidth - SLIDEOVER_GUTTER;
  return Math.max(Math.min(minWidth, viewportWidth), Math.min(maxWidth, room));
}

// The width shown: the preferred width held between the bounds for the window as it is now. The
// preferred width is kept as it was, so it comes back when the window grows again.
export function slideoverWidth(preferred: number, viewportWidth: number, minWidth: number, maxWidth: number): number {
  const max = slideoverMaxWidth(viewportWidth, maxWidth, minWidth);
  const min = Math.min(minWidth, max);
  return Math.round(Math.max(min, Math.min(max, preferred)));
}
