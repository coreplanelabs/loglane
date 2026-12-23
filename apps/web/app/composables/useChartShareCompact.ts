import type { InjectionKey } from "vue";

// Charts show a labelled "Share" button, except where many charts sit side by side in small tiles (a
// dashboard's widgets): there the button is the icon alone. A dashboard widget provides this once and every
// chart inside it picks it up, so the charts need no extra prop.
const KEY: InjectionKey<boolean> = Symbol("chart-share-compact");

export function provideChartShareCompact() {
  provide(KEY, true);
}

export function useChartShareCompact(): boolean {
  return inject(KEY, false);
}
