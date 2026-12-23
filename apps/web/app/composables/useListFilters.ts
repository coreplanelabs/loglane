import { type MaybeRefOrGetter, type Ref, toValue } from "vue";
import { filterOptionCounts, hiddenRowCount, type ListFilterProperty, type ListFilters, sameFilterValue } from "~/utils/list-filters";

// What a list's filter menu and chip row read beside the filters themselves: whether any chip is on, how many
// rows each value would list, and how many rows the chips hide. `cleared` is what Clear filters goes back to,
// the preset tab's own filters, which are not chips.
export function useListFilters<T, F extends string>(options: {
  properties: MaybeRefOrGetter<ListFilterProperty[]>;
  filters: Ref<ListFilters<F>>;
  rows: Ref<readonly T[]>;
  matches: (row: T, filters: ListFilters<F>) => boolean;
  cleared?: () => ListFilters<F>;
}) {
  const { filters, rows, matches } = options;
  const cleared = options.cleared ?? ((): ListFilters<F> => ({}));
  const filtersOn = computed(() => {
    const base = cleared();
    return toValue(options.properties).some((property) => {
      const value = filters.value[property.key as F];
      return !!value && !sameFilterValue(base[property.key as F], value);
    });
  });

  function counts(key: string) {
    const property = toValue(options.properties).find((candidate) => candidate.key === key);
    if (!property) return null;
    return filterOptionCounts(
      rows.value,
      matches,
      filters.value,
      key as F,
      property.options.map((option) => option.value),
    );
  }

  const hiddenCount = computed(() => (filtersOn.value ? hiddenRowCount(rows.value, matches, filters.value, cleared()) : 0));

  return { filtersOn, counts, hiddenCount };
}
