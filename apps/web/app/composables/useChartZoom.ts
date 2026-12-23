import type { InjectionKey } from "vue";

// A page that owns a time range provides what to do with a span dragged on one of its charts; every chart
// under it (Explorer, dashboard widgets, a service's charts…) then allows click and drag to zoom in. Charts
// on a page that provides nothing, such as a public dashboard, do not.
export type ChartZoom = (from: number, to: number) => void;
const KEY: InjectionKey<ChartZoom> = Symbol("chart-zoom");

export function provideChartZoom(zoom: ChartZoom): void {
  provide(KEY, zoom);
}

export function useChartZoom(): ChartZoom | null {
  return inject(KEY, null);
}
