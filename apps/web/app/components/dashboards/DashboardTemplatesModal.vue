<script setup lang="ts">
import { Icon } from "~/components/ui/icon";
import { Input } from "~/components/ui/input";
import { SearchIcon, SparklesIcon } from "~/utils/icons";
import { type DashboardTemplate, FEATURED_TEMPLATES, searchTemplates } from "~/utils/telemetry/dashboard-templates";
import { CATALOG_GROUPS } from "~/utils/telemetry/query-catalog";
import DashboardTemplateCard from "./DashboardTemplateCard.vue";

// Every dashboard template, by kind: Recommended and the catalog's groups on the left (databases, queues, AWS…),
// the selected one's templates on the right. Add dashboard is the page's: it saves and opens the dashboard.
const props = defineProps<{ adding: string | null; recommended?: DashboardTemplate[] | null }>();
const emit = defineEmits<{ add: [template: DashboardTemplate] }>();
const open = defineModel<boolean>("open", { default: false });

const RECOMMENDED = "Recommended";
const search = ref("");
const searchBox = ref<HTMLElement | null>(null);
// The dialog hands focus to its close button; the search is what one opens it to use.
const focusSearch = (event: Event) => {
  event.preventDefault();
  searchBox.value?.querySelector("input")?.focus();
};

const matches = computed(() => searchTemplates(search.value));
const sections = computed(() =>
  [
    ...(search.value.trim() ? [] : [{ id: RECOMMENDED, label: RECOMMENDED, templates: props.recommended ?? FEATURED_TEMPLATES }]),
    ...CATALOG_GROUPS.map((group) => ({ id: group, label: group, templates: matches.value.filter((template) => template.group === group) })),
  ].filter((section) => section.templates.length),
);
const selectedId = ref(RECOMMENDED);
// The selection follows the search: when it filters out the selected group, the first group with a match is shown.
const selected = computed(() => sections.value.find((section) => section.id === selectedId.value) ?? sections.value[0] ?? null);

watch(open, (isOpen) => {
  if (!isOpen) return;
  search.value = "";
  selectedId.value = RECOMMENDED;
});
</script>

<template>
  <UModal v-model:open="open" title="Dashboard templates" :ui="{ content: 'sm:max-w-6xl h-[min(48rem,calc(100dvh-4rem))]', body: 'p-0 sm:p-0 flex min-h-0 flex-1' }" :content="{ onOpenAutoFocus: focusSearch }">
    <template #body>
      <div class="flex min-h-0 w-64 shrink-0 flex-col border-r border-(--ui-border)">
        <div ref="searchBox" class="relative p-3">
          <Icon :icon="SearchIcon" class="pointer-events-none absolute top-1/2 left-5.5 size-3.5 -translate-y-1/2 text-(--ui-text-dimmed)" />
          <Input v-model="search" placeholder="Search templates" aria-label="Search templates" class="pl-8" />
        </div>
        <nav aria-label="Template groups" class="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
          <button
            v-for="section in sections"
            :key="section.id"
            type="button"
            class="flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left text-sm transition-colors"
            :class="
              selected?.id === section.id
                ? 'bg-(--ui-bg-elevated) text-(--ui-text-highlighted)'
                : 'text-(--ui-text-toned) hover:bg-(--ui-bg-elevated)/60 hover:text-(--ui-text-highlighted)'
            "
            :aria-current="selected?.id === section.id ? 'true' : undefined"
            @click="selectedId = section.id"
          >
            <Icon v-if="section.id === RECOMMENDED" :icon="SparklesIcon" class="size-4 shrink-0 text-(--ui-text-muted)" />
            <span class="min-w-0 flex-1 truncate">{{ section.label }}</span>
            <span class="text-xs tabular-nums text-(--ui-text-dimmed)">{{ section.templates.length }}</span>
          </button>
          <p v-if="!sections.length" class="px-2.5 py-1.5 text-sm text-(--ui-text-muted)">No template matches "{{ search }}"</p>
        </nav>
      </div>

      <section v-if="selected" :key="selected.id" :aria-label="selected.label" class="min-h-0 flex-1 overflow-y-auto p-5">
        <h3 class="text-sm font-medium text-(--ui-text-highlighted)">{{ selected.label }}</h3>
        <ul class="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
          <li v-for="template in selected.templates" :key="template.id">
            <DashboardTemplateCard :template="template" :busy="adding === template.id" :disabled="!!adding && adding !== template.id" @add="emit('add', template)" />
          </li>
        </ul>
      </section>
    </template>
  </UModal>
</template>
