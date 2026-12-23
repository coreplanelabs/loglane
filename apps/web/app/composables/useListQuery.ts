import type { LocationQueryRaw } from "vue-router";
import { DEFAULT_PAGE_SIZE, PAGE_SIZES } from "~/utils/record-list";

// A list's state in the URL (search, filters, sort, page), so a link or a reload shows the same view. Writes
// made in one tick go out as one router.replace, and are read back at once from `written` until the route
// shows them: the router lands a write a tick later, and a list that read only the route would draw a frame
// with half its state. Changing anything but the page goes back to page one. With `prefix`, two lists on one
// page keep apart (`rules.search`, `incidents.search`).
export function useListQuery(options: { prefix?: string } = {}) {
  const route = useRoute();
  const router = useRouter();
  const name = (key: string) => (options.prefix ? `${options.prefix}.${key}` : key);
  const pageKey = name("page");

  const written = shallowRef<LocationQueryRaw | null>(null);
  const current = (): LocationQueryRaw => written.value ?? route.query;
  watch(
    () => route.query,
    () => {
      written.value = null;
    },
  );

  let pending: LocationQueryRaw | null = null;
  const path = route.path;
  function setQuery(key: string, value: string | undefined) {
    const queued = pending !== null;
    pending = { ...(pending ?? current()), ...(key === pageKey ? {} : { [pageKey]: undefined }), [key]: value };
    written.value = pending;
    if (queued) return;
    queueMicrotask(() => {
      const query = pending;
      pending = null;
      // A list whose page has been left must not write its state over the next page's URL.
      if (!query || router.currentRoute.value.path !== path) return;
      void router.replace({ query });
    });
  }

  function text(key: string) {
    const full = name(key);
    return computed({
      get: () => {
        const value = current()[full];
        return typeof value === "string" ? value : "";
      },
      set: (value: string) => setQuery(full, value || undefined),
    });
  }

  const page = computed({
    get: () => {
      const value = Number(current()[pageKey]);
      return Number.isSafeInteger(value) && value > 0 ? value : 1;
    },
    set: (value: number) => setQuery(pageKey, value > 1 ? String(value) : undefined),
  });
  const perPageKey = name("perPage");
  const perPage = computed({
    get: () => PAGE_SIZES.find((size) => size === Number(current()[perPageKey])) ?? DEFAULT_PAGE_SIZE,
    set: (value: number) => setQuery(perPageKey, value === DEFAULT_PAGE_SIZE ? undefined : String(value)),
  });

  return { text, page, perPage };
}
