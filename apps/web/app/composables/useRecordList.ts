import { type MaybeRefOrGetter, type WritableComputedRef, toValue } from "vue";
import type { ListFilters } from "~/utils/list-filters";
import {
  clampPage,
  DEFAULT_PAGE_SIZE,
  formatSort,
  matchesFilters,
  matchesQuery,
  normalizeQuery,
  pageCount,
  pageRows,
  parseSort,
  type RecordListSort,
  type SortValue,
  sortRows,
} from "~/utils/record-list";
import { useListQuery } from "./useListQuery";

const SEARCH_URL_DELAY_MS = 300;

// A list loaded whole in the browser, with a name search,
// filters (each a URL key, which a preset tab is too), a sort, pages, and row selection. The search box
// matches on every keystroke; the URL follows once typing pauses. `url: false` keeps the state in memory,
// for a list inside a panel or a modal that must not write the page's URL.
export type RecordListOptions<T, F extends string> = {
  rows: MaybeRefOrGetter<readonly T[] | null | undefined>;
  filterKeys: readonly F[];
  defaultSort: RecordListSort;
  searchFields: (row: T) => ReadonlyArray<string | null | undefined>;
  // Whether a row passes the filters. Defaults to each key naming a field of the row (utils/record-list matchesFilters).
  matches?: (row: T, filters: ListFilters<F>) => boolean;
  // A row's value for a sort key. Defaults to the field of that name.
  sortValue?: (row: T, key: string) => SortValue;
  getId?: (row: T) => string;
  url?: boolean | { prefix: string };
};

function memoryState() {
  const values = reactive<Record<string, string>>({});
  const page = ref(1);
  const perPage = ref(DEFAULT_PAGE_SIZE);
  const text = (key: string) =>
    computed({
      get: () => values[key] ?? "",
      set: (value: string) => {
        values[key] = value;
        page.value = 1;
      },
    });
  return { text, page: page as unknown as WritableComputedRef<number>, perPage: perPage as unknown as WritableComputedRef<number> };
}

export function useRecordList<T, F extends string>(options: RecordListOptions<T, F>) {
  const state = options.url === false ? memoryState() : useListQuery({ prefix: typeof options.url === "object" ? options.url.prefix : undefined });
  const matches = options.matches ?? ((row: T, filters: ListFilters<F>) => matchesFilters(row as object, filters));
  const sortValue = options.sortValue ?? ((row: T, key: string) => (row as Record<string, unknown>)[key] as SortValue);
  const getId = options.getId ?? ((row: T) => String((row as { id: unknown }).id));

  const filterParams = Object.fromEntries(options.filterKeys.map((key) => [key, state.text(key)])) as Record<F, WritableComputedRef<string>>;
  const isFilterKey = (key: string): key is F => (options.filterKeys as readonly string[]).includes(key);
  const filters = computed(() => {
    const applied: ListFilters<F> = {};
    for (const key of options.filterKeys) {
      if (filterParams[key].value) applied[key] = filterParams[key].value;
    }
    return applied;
  });
  function setFilter(key: string, value: string) {
    if (isFilterKey(key)) filterParams[key].value = value;
  }
  function setFilters(next: Partial<Record<string, string>>) {
    for (const key of options.filterKeys) filterParams[key].value = next[key] ?? "";
  }

  const sortParam = state.text("sort");
  const parsedSort = computed(() => parseSort(sortParam.value));
  const customSort = computed(() => parsedSort.value !== null);
  const sort = computed((): RecordListSort => parsedSort.value ?? options.defaultSort);
  function setSort(next: RecordListSort | null) {
    sortParam.value = formatSort(next);
  }

  const search = state.text("search");
  const query = ref(search.value);
  let searchTimer: ReturnType<typeof setTimeout> | undefined;
  watch(query, (value) => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      search.value = value.trim();
    }, SEARCH_URL_DELAY_MS);
  });
  watch(search, (value) => {
    if (value !== query.value.trim()) query.value = value;
  });
  onScopeDispose(() => clearTimeout(searchTimer));

  const loading = computed(() => toValue(options.rows) == null);
  const allRows = computed<T[]>(() => [...(toValue(options.rows) ?? [])]);
  // Rows the search keeps, before the filters: what filter counts and the hidden count are read against.
  const searchedRows = computed(() => {
    const needle = normalizeQuery(query.value);
    return needle ? allRows.value.filter((row) => matchesQuery(options.searchFields(row), needle)) : allRows.value;
  });
  const filteredRows = computed(() => {
    const applied = filters.value;
    const kept = Object.keys(applied).length ? searchedRows.value.filter((row) => matches(row, applied)) : searchedRows.value;
    return sortRows(kept, sort.value, sortValue);
  });

  const perPage = state.perPage;
  const totalPages = computed(() => pageCount(filteredRows.value.length, perPage.value));
  const page = computed({
    get: () => clampPage(state.page.value, filteredRows.value.length, perPage.value),
    set: (value: number) => {
      state.page.value = value;
    },
  });
  const rows = computed(() => pageRows(filteredRows.value, page.value, perPage.value));

  // Selection is keyed by row id, as UTable's row-selection model is with `get-row-id`. It is cleared whenever
  // the rows on screen change, so a bulk action never reaches a row the user can no longer see.
  const rowSelection = ref<Record<string, boolean>>({});
  const selectedRows = computed(() => filteredRows.value.filter((row) => rowSelection.value[getId(row)]));
  function clearSelection() {
    rowSelection.value = {};
  }
  watch([filters, page, perPage, () => formatSort(sort.value), () => normalizeQuery(query.value)], clearSelection);
  // A row that went away (deleted, reloaded) leaves the selection.
  watch(allRows, (next) => {
    const ids = new Set(next.map(getId));
    const kept = Object.fromEntries(Object.entries(rowSelection.value).filter(([id, on]) => on && ids.has(id)));
    if (Object.keys(kept).length !== Object.keys(rowSelection.value).length) rowSelection.value = kept;
  });

  return {
    query,
    filters,
    setFilter,
    setFilters,
    sort,
    customSort,
    setSort,
    page,
    perPage,
    totalPages,
    rows,
    allRows,
    searchedRows,
    filteredRows,
    loading,
    rowSelection,
    selectedRows,
    clearSelection,
    getId,
  };
}
