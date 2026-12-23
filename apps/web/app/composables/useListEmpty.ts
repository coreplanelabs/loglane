import type { Ref } from "vue";

export type TabEmptyCopy = { title: string; description: string };
export type ListEmpty = { kind: "filters" } | { kind: "search" } | ({ kind: "tab" } & TabEmptyCopy) | ({ kind: "none" } & TabEmptyCopy);

// The state that stands in for the table when it shows no rows: nothing at all yet (`none`, the list's own
// first-run copy), a search that matches nothing, chips that hide everything, or a preset tab with nothing in it.
// Null while loading or when rows show.
export function useListEmpty(options: {
  allRows: Ref<readonly unknown[]>;
  rows: Ref<readonly unknown[]>;
  loading: Ref<boolean>;
  query: Ref<string>;
  filtersOn: Ref<boolean>;
  none: TabEmptyCopy;
  tab?: () => TabEmptyCopy | undefined;
}) {
  return computed((): ListEmpty | null => {
    if (options.loading.value || options.rows.value.length > 0) return null;
    if (options.allRows.value.length === 0) return { kind: "none", ...options.none };
    if (options.query.value.trim()) return { kind: "search" };
    if (options.filtersOn.value) return { kind: "filters" };
    const copy = options.tab?.();
    return copy ? { kind: "tab", ...copy } : { kind: "filters" };
  });
}
