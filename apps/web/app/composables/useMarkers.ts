import { type InjectionKey, inject, type MaybeRefOrGetter, provide, readonly, ref, type Ref, toValue, watch } from "vue";
import { useMarkersApi } from "~/composables/api/markers";
import { type Marker, markersWindowKey } from "~/utils/markers-types";

// The markers of a time window, for the charts that cover it. Requests are shared: every chart of a
// page asks for the same window, so a dashboard with twenty widgets sends one request, and an answer is
// reused for half a minute. Markers decorate charts, so a failed request shows none instead of an error.
const TTL_MS = 30_000;
const cache = new Map<string, { at: number; request: Promise<Marker[]> }>();
// Bumped when markers change, so every chart on screen fetches again.
const generation = ref(0);
// For a page that loads markers on its own (the Markers list), to load again when they change.
export const markersGeneration = readonly(generation);

function fetchWindow(from: number, to: number): Promise<Marker[]> {
  const window = markersWindowKey(from, to);
  const hit = cache.get(window.key);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.request;
  const request = useMarkersApi()
    .list({ from: window.from, to: window.to, limit: 500 })
    .catch(() => {
      cache.delete(window.key);
      return [] as Marker[];
    });
  cache.set(window.key, { at: Date.now(), request });
  return request;
}

// Drops every cached window, after a marker was created, changed or deleted.
export function invalidateMarkers() {
  cache.clear();
  generation.value++;
}

// A snapshot page draws the markers frozen with it: every chart under it takes them from here, filtered to
// its own window, and asks the api for none.
const FROZEN: InjectionKey<Ref<Marker[]>> = Symbol("frozen-markers");
export function provideFrozenMarkers(markers: Ref<Marker[]>) {
  provide(FROZEN, markers);
}
const touches = (marker: Marker, from: number, to: number) => marker.startTime <= to && (marker.startTime >= from || (marker.endTime ?? marker.startTime) >= from);

export function useMarkers(window: MaybeRefOrGetter<{ from: number; to: number } | null | undefined>) {
  const markers = ref<Marker[]>([]);
  const frozen = inject(FROZEN, null);
  if (frozen) {
    watch(
      () => [toValue(window), frozen.value] as const,
      ([value, list]) => (markers.value = value && value.to > value.from ? list.filter((marker) => touches(marker, value.from, value.to)) : []),
      { immediate: true, deep: true },
    );
    return { markers };
  }
  let runId = 0;
  watch(
    () => [toValue(window), generation.value] as const,
    async ([value]) => {
      const id = ++runId;
      if (!value || !(value.to > value.from)) {
        markers.value = [];
        return;
      }
      const result = await fetchWindow(value.from, value.to);
      if (id === runId) markers.value = result;
    },
    { immediate: true, deep: true },
  );
  return { markers };
}
