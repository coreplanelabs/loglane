<script setup lang="ts" generic="T extends string">
import { DropdownMenu, DropdownMenuContent, DropdownMenuFilter, DropdownMenuItem, DropdownMenuTrigger } from "~/components/ui/dropdown-menu";
import { useMutationObserver } from "@vueuse/core";
import { PICKER_ITEM, PICKER_ITEM_CURRENT } from "~/utils/telemetry/labels";

const props = defineProps<{ options: Array<{ value: T; label: string; description?: string; note?: string }>; heading: string }>();
const model = defineModel<T>({ required: true });

const open = ref(false);
const term = ref("");
const highlighted = shallowRef<T | null>(null);
const list = ref<HTMLElement | null>(null);

// The search box keeps focus while the arrow keys move the highlight, so the item that shows its
// description is the one the menu marks highlighted, not the focused one.
useMutationObserver(
  list,
  () => {
    const value = list.value?.querySelector<HTMLElement>("[data-highlighted][data-value]")?.dataset.value;
    highlighted.value = props.options.find((option) => option.value === value)?.value ?? null;
  },
  { subtree: true, attributes: true, attributeFilter: ["data-highlighted"] },
);

watch(open, (isOpen) => {
  if (isOpen) return;
  term.value = "";
  highlighted.value = null;
});

const shown = computed(() => {
  const needle = term.value.trim().toLowerCase();
  return needle ? props.options.filter((option) => option.label.toLowerCase().includes(needle)) : props.options;
});
const described = computed(() => props.options.find((option) => option.value === (highlighted.value ?? model.value)));
const withDescriptions = computed(() => props.options.some((option) => option.description));
</script>

<template>
  <DropdownMenu v-model:open="open">
    <DropdownMenuTrigger as-child>
      <slot />
    </DropdownMenuTrigger>
    <DropdownMenuContent align="start" :class="withDescriptions ? 'max-h-90 w-[26rem] max-w-[calc(100vw-1rem)]' : 'max-h-80 min-w-48'">
      <div class="flex items-start gap-1">
        <div ref="list" class="flex min-w-0 flex-1 flex-col">
          <DropdownMenuFilter v-if="options.length > 6" v-model="term" placeholder="Search…" class="mx-0 mt-0 w-full rounded-md bg-(--ui-bg-elevated) px-2 shadow-none" />
          <p class="px-1.5 pt-1.5 pb-1 text-[11px] font-medium uppercase tracking-wide text-(--ui-text-muted)">{{ heading }}</p>
          <DropdownMenuItem
            v-for="option in shown"
            :key="option.value"
            :text-value="option.label"
            :data-value="option.value"
            :class="option.value === model ? PICKER_ITEM_CURRENT : PICKER_ITEM"
            @select="model = option.value"
          >
            <span class="min-w-0 flex-1 truncate text-xs">{{ option.label }}</span>
          </DropdownMenuItem>
          <p v-if="shown.length === 0" class="px-1.5 py-2 text-xs text-(--ui-text-muted)">Nothing matches “{{ term.trim() }}”.</p>
        </div>
        <!-- The highlighted option's description, split from the list by a hairline. -->
        <div v-if="withDescriptions" class="sticky top-0 hidden min-h-48 w-44 shrink-0 flex-col gap-2 self-stretch border-l border-(--ui-border) py-1.5 pr-1.5 pl-3 sm:flex">
          <template v-if="described">
            <p class="text-xs font-medium text-(--ui-text-highlighted)">{{ described.label }}</p>
            <p class="text-xs leading-relaxed text-(--ui-text-muted)">{{ described.description }}</p>
            <p v-if="described.note" class="text-[11px] text-(--ui-text-dimmed)">{{ described.note }}</p>
          </template>
        </div>
      </div>
    </DropdownMenuContent>
  </DropdownMenu>
</template>
