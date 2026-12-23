import type { MaybeRefOrGetter } from "vue";
import { clampRange, pageRange, parseStoredRange, routeRange, sameRange, withRouteRange } from "~/utils/global-timeframe";
import type { TimeRange } from "~/utils/telemetry/query";

const STORAGE_KEY = "loglane.timeframe";

function readStored(): TimeRange | null {
  if (!import.meta.client) return null;
  try {
    return parseStoredRange(window.localStorage.getItem(STORAGE_KEY));
  } catch {
    return null;
  }
}

// The range the user picked last, on any page: the one source every page with a time range opens on when its
// URL carries none. It is null until a range is first picked (or opened from a link), so each page keeps its
// own default until then. It is kept in localStorage, so a new tab or a reload starts on it too.
export function useGlobalTimeframe() {
  const range = useState<TimeRange | null>("loglane-global-timeframe", readStored);

  function set(next: TimeRange) {
    if (sameRange(range.value, next)) return;
    range.value = next;
    if (!import.meta.client) return;
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Storage can be full or blocked; the range still follows the user for this session.
    }
  }

  return { range: readonly(range), set };
}

// A page whose range lives in its URL as `last=` or `from=&to=`. Opened without one, it takes the global range
// and writes it into its URL, so the address stays a link to what is on screen; opened with one, that range
// becomes the global range. `applyRange` (the picker, a drag on a chart) moves both.
export function usePageTimeRange(options: { fallback: MaybeRefOrGetter<TimeRange>; maxDays?: MaybeRefOrGetter<number | undefined>; resetKeys?: readonly string[] }) {
  const route = useRoute();
  const router = useRouter();
  const global = useGlobalTimeframe();
  // While the router leaves this page, the route already describes the next one; only this page's own route is synced.
  const pageName = route.name;

  // The same range keeps the same object, so writing it into the URL (or changing another query key) does not reload the page's data.
  let current: TimeRange | null = null;
  const range = computed<TimeRange>(() => {
    const next = pageRange(route.query, global.range.value, toValue(options.fallback), toValue(options.maxDays));
    if (current && sameRange(current, next)) return current;
    current = next;
    return next;
  });

  function applyRange(next: TimeRange) {
    global.set(next);
    void router.replace({ query: withRouteRange(route.query, next, options.resetKeys) });
  }

  // Only the URL is watched: `applyRange` moves the global range before the router has replaced the URL, and
  // reacting to that would read the old URL range back into the global range.
  watch(
    () => [route.name, JSON.stringify(routeRange(route.query))] as const,
    () => {
      if (route.name !== pageName) return;
      // A URL range that is only the global range held to this page's limit leaves the global range as it is,
      // so a page with a shorter limit does not shorten the range for every other page.
      const held = global.range.value ? clampRange(global.range.value, toValue(options.maxDays)) : null;
      if (routeRange(route.query)) {
        if (!sameRange(held, range.value)) global.set(range.value);
      } else if (global.range.value) void router.replace({ query: withRouteRange(route.query, range.value) });
    },
    { immediate: true },
  );

  return { range, applyRange };
}
