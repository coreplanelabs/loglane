import { h } from "vue";
import SortHeader from "~/components/tables/SortHeader.vue";
import type { RecordListSort } from "./record-list";

// Every table sorts from its column headers (SortHeader). A column passes `header: sortHeader("Label")`
// and gives TanStack a value to sort by (`accessorFn`, or `accessorKey`); a list kept by useRecordList
// sorts itself instead and binds its sort to the table with listSorting, so the header and the toolbar's
// sort menu show the same order.

// What a header needs of TanStack's column and table (Nuxt UI's table runs TanStack; the app does not depend
// on it directly).
export type SortingState = Array<{ id: string; desc: boolean }>;
export type SortColumn = { id: string; getIsSorted: () => false | "asc" | "desc" };
export type SortTable = { setSorting: (sorting: SortingState) => void };

// Unsorted, then highest first, then lowest first, then back to unsorted.
export function nextSort(current: false | "asc" | "desc"): "asc" | "desc" | null {
  if (!current) return "desc";
  if (current === "desc") return "asc";
  return null;
}

// `label` may be a getter, for a header whose text changes (a time column names the zone the page shows).
export function sortHeader(label: string | (() => string), align: "left" | "right" = "left") {
  return ({ column, table }: { column: SortColumn; table: SortTable }) =>
    h("div", { class: align === "right" ? "flex justify-end" : "flex" }, [h(SortHeader, { label: typeof label === "function" ? label() : label, column, table, align })]);
}

// The table's sorting state for a useRecordList list: its custom sort shows as the sorted column (the
// default order shows no arrow, as nothing was changed), and a header click sets the list's sort.
export function listSorting(list: { sort: Ref<RecordListSort>; customSort: Ref<boolean>; setSort: (next: RecordListSort | null) => void }) {
  return computed<SortingState>({
    get: () => (list.customSort.value ? [{ id: list.sort.value.key, desc: list.sort.value.direction === "desc" }] : []),
    set: (next) => {
      const first = next[0];
      list.setSort(first ? { key: first.id, direction: first.desc ? "desc" : "asc" } : null);
    },
  });
}

// TanStack sorts nulls as values; this puts rows without a value last whichever way the column sorts.
export const NULLS_LAST = { sortUndefined: "last" as const };
