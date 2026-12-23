import type { OutlierSelection, Timeframe } from "@loglane/telemetry/query";
import type { InjectionKey, Ref } from "vue";
import type { ExplorerQuery } from "~/utils/telemetry/query";

// What a page could share as a snapshot: the query whose results are on screen, the window they cover,
// and the Outliers comparison open under them. The results view fills it in; the page's Share menu reads it.
export type ShownResults = { query: ExplorerQuery; timeframe: Timeframe; outliers: OutlierSelection | null };

const KEY: InjectionKey<Ref<ShownResults | null>> = Symbol("shown-results");

export function provideShownResults(): Ref<ShownResults | null> {
  const shown = ref<ShownResults | null>(null);
  provide(KEY, shown);
  return shown;
}

export function useShownResults(): Ref<ShownResults | null> | null {
  return inject(KEY, null);
}
