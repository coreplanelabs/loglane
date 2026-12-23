import type { InjectionKey, Ref } from "vue";

// The series the pointer is on, shared by everything that draws it: a chart's lines, its tooltip and
// legend, and the table under it. A page that shows one query several ways (Explorer's charts and table,
// the metrics page) provides it once, so hovering any of them lights up the same group everywhere. Keyed by
// group signature; null when nothing is hovered.
const KEY: InjectionKey<Ref<string | null>> = Symbol("series-highlight");

/** A page or view: one highlight for every chart and table under it. */
export function provideSeriesHighlight(): Ref<string | null> {
  const highlight = ref<string | null>(null);
  provide(KEY, highlight);
  return highlight;
}

/** The highlight provided above, or one of this component's own when nothing provides it. */
export function useSeriesHighlight(): Ref<string | null> {
  return inject(KEY, null) ?? ref<string | null>(null);
}

/** A chart: the highlight above (or its own), passed on to its legend and tooltip. */
export function shareSeriesHighlight(): Ref<string | null> {
  const highlight = useSeriesHighlight();
  provide(KEY, highlight);
  return highlight;
}
