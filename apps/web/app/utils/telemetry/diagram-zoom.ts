export interface DiagramViewport {
  x: number;
  y: number;
  zoom: number;
}

// The zoom step of d3-zoom, which Vue Flow uses, for a wheel event with Ctrl: a trackpad pinch or Ctrl+scroll.
function pinchDelta(deltaY: number, deltaMode: number): number {
  return -deltaY * (deltaMode === 1 ? 0.05 : deltaMode ? 1 : 0.002) * 10;
}

// The viewport after a pinch at a point of the pane. The point stays under the pointer, and the zoom stays between
// the bounds.
export function pinchZoom(
  viewport: DiagramViewport,
  point: { x: number; y: number },
  wheel: { deltaY: number; deltaMode: number },
  bounds: { min: number; max: number },
): DiagramViewport {
  const zoom = Math.max(bounds.min, Math.min(bounds.max, viewport.zoom * 2 ** pinchDelta(wheel.deltaY, wheel.deltaMode)));
  const scale = zoom / viewport.zoom;
  return { x: point.x - (point.x - viewport.x) * scale, y: point.y - (point.y - viewport.y) * scale, zoom };
}
