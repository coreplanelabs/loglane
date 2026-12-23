<script setup lang="ts">
import { useResizeObserver } from "@vueuse/core";
import { Button } from "~/components/ui/button";
import { Icon } from "~/components/ui/icon";
import { PlusIcon } from "~/utils/icons";
import { type ListFilterProperty, sameFilterValue } from "~/utils/list-filters";
import FilterChip from "./FilterChip.vue";
import FilterMenu from "./FilterMenu.vue";

// A list's filter row, in its ListHeader under the toolbar: every filter that is on as a chip, then + to add
// another, then Clear. It folds open with the first chip and away with the last. `base` holds the filters the
// preset tab holds itself, which are not chips. Chips keep the order they came in.
const props = withDefaults(
  defineProps<{
    properties: ListFilterProperty[];
    filters: Partial<Record<string, string>>;
    counts?: (key: string) => Map<string, number> | null;
    base?: Partial<Record<string, string>>;
  }>(),
  { counts: undefined, base: () => ({}) },
);
const emit = defineEmits<{ update: [key: string, raw: string]; clear: [] }>();

type Chip = { key: string; property: ListFilterProperty; value: string };

const chipsInListOrder = computed<Chip[]>(() =>
  props.properties.flatMap((property) => {
    const value = props.filters[property.key];
    if (!value || sameFilterValue(props.base[property.key], value)) return [];
    return [{ key: property.key, property, value }];
  }),
);

const arrival = ref<string[]>([]);
watch(
  () => chipsInListOrder.value.map((chip) => chip.key),
  (keys) => {
    const kept = arrival.value.filter((key) => keys.includes(key));
    arrival.value = [...kept, ...keys.filter((key) => !kept.includes(key))];
  },
  { immediate: true },
);
const chips = computed(() => [...chipsInListOrder.value].sort((a, b) => arrival.value.indexOf(a.key) - arrival.value.indexOf(b.key)));
const open = computed(() => chips.value.length > 0);

// The row keeps its last chips while it closes, so it folds away with them instead of emptying first.
const shownChips = ref<Chip[]>(chips.value);
watch(chips, (next) => {
  if (next.length) shownChips.value = next;
});

// The height follows the measured content, so a chip wrapping onto a second line eases what is below.
const content = useTemplateRef<HTMLElement>("content");
const contentHeight = ref<number | null>(null);
const easing = ref(false);
useResizeObserver(content, ([entry]) => {
  if (!entry) return;
  contentHeight.value = entry.borderBoxSize[0]?.blockSize ?? entry.contentRect.height;
  if (!easing.value) requestAnimationFrame(() => (easing.value = true));
});
const height = computed(() => (!open.value ? "0px" : contentHeight.value === null ? "auto" : `${contentHeight.value}px`));
</script>

<template>
  <div
    class="shrink-0 overflow-hidden"
    :class="[open ? 'opacity-100' : 'opacity-0', easing && 'transition-[height,opacity] duration-200 ease-out motion-reduce:transition-none']"
    :style="{ height }"
    :inert="!open"
    :data-filter-row="open ? 'open' : 'closed'"
  >
    <div ref="content" class="-mr-2 flex items-start gap-2 py-px">
      <div class="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
        <FilterChip
          v-for="chip in shownChips"
          :key="chip.key"
          :property="chip.property"
          :value="chip.value"
          :properties="properties"
          :filters="filters"
          :counts="counts"
          @update="(key, raw) => emit('update', key, raw)"
        />
        <FilterMenu :properties="properties" :filters="filters" :counts="counts" @update="(key, raw) => emit('update', key, raw)">
          <Button variant="ghost" size="icon-xs" aria-label="Add filter" class="text-(--ui-text-dimmed) hover:text-(--ui-text)">
            <Icon :icon="PlusIcon" />
          </Button>
        </FilterMenu>
      </div>
      <Button variant="ghost" size="xs" class="shrink-0 text-(--ui-text-muted)" @click="emit('clear')">Clear</Button>
    </div>
  </div>
</template>
