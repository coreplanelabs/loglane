<script setup lang="ts">
import type { CommandPaletteGroup, CommandPaletteItem } from "@nuxt/ui";
import type { SavedQuery } from "~/utils/api-types";
import { BookmarkIcon, CheckIcon, RefreshCwIcon, SearchIcon, SettingsIcon } from "~/utils/icons";
import { VIEW_LABELS } from "~/utils/telemetry/labels";
const wp = useWorkspacePath();

// Quick open for saved queries: a search field in the query builder's header (or ⌘K anywhere on the page)
// opens a palette that finds a saved query by name or description as you type, and Enter opens it.
const props = defineProps<{ queries: SavedQuery[] | null; failed: boolean; active: SavedQuery | null }>();
const emit = defineEmits<{ open: [query: SavedQuery]; retry: [] }>();

const open = ref(false);
// ⌘K works from inside a text field too: it types nothing there.
defineShortcuts({ meta_k: { usingInput: true, handler: () => (open.value = !open.value) } });

const groups = computed<CommandPaletteGroup<CommandPaletteItem>[]>(() => {
  const queries = props.queries ?? [];
  const found: CommandPaletteGroup<CommandPaletteItem> = {
    id: "queries",
    label: "Saved queries",
    items: queries.map((query) => ({
      id: query.id,
      label: query.name,
      suffix: query.description ?? undefined,
      icon: query.id === props.active?.id ? CheckIcon : BookmarkIcon,
      view: VIEW_LABELS[query.query.view],
      onSelect: () => {
        open.value = false;
        emit("open", query);
      },
    })),
  };
  const manage: CommandPaletteGroup<CommandPaletteItem> = {
    id: "manage",
    items: [
      ...(props.queries === null && props.failed
        ? [{ id: "retry", label: "Could not load the saved queries. Try again", icon: RefreshCwIcon, onSelect: () => emit("retry") }]
        : []),
      { id: "manage", label: "Manage saved queries", icon: SettingsIcon, onSelect: () => navigateTo(wp("/queries")) },
    ],
  };
  return [found, manage];
});
// The view a saved query opens in (Visualisation, Requests…), shown at the end of its row.
const viewOf = (item: CommandPaletteItem) => (item as CommandPaletteItem & { view?: string }).view;
const isMac = computed(() => import.meta.client && /Mac|iPhone|iPad/.test(navigator.platform));
</script>

<template>
  <button
    type="button"
    class="flex h-7 min-w-0 flex-1 items-center gap-2 rounded-md border border-(--ui-border) bg-(--ui-bg-elevated)/50 px-2 text-xs text-(--ui-text-dimmed) transition-colors hover:border-(--ui-border-accented) hover:text-(--ui-text-muted)"
    aria-label="Open a saved query"
    @click="open = true"
  >
    <UIcon :name="SearchIcon" class="size-3.5 shrink-0" />
    <span class="min-w-0 flex-1 truncate text-left">Open a saved query…</span>
    <span class="flex shrink-0 items-center gap-0.5"><UKbd size="sm">{{ isMac ? "⌘" : "Ctrl" }}</UKbd><UKbd size="sm">K</UKbd></span>
  </button>
  <UModal v-model:open="open" :ui="{ content: 'sm:max-w-xl' }" title="Open a saved query" description="Find a saved query by name or description.">
    <template #content>
      <UCommandPalette
        :groups="groups"
        :loading="queries === null && !failed"
        placeholder="Search saved queries…"
        :fuse="{ fuseOptions: { keys: ['label', 'suffix'] } }"
        close
        class="h-96"
        @update:open="(value: boolean) => (open = value)"
      >
        <template #item-trailing="{ item }">
          <span v-if="viewOf(item)" class="shrink-0 text-xs text-(--ui-text-dimmed)">{{ viewOf(item) }}</span>
        </template>
        <template #empty>
          <p class="p-6 text-center text-sm text-(--ui-text-muted)">
            {{ queries?.length === 0 ? "No saved queries yet. Save the query you are on from the … menu." : "No saved query matches." }}
          </p>
        </template>
      </UCommandPalette>
    </template>
  </UModal>
</template>
