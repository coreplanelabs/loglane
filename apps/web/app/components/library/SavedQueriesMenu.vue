<script setup lang="ts">
import { Button } from "~/components/ui/button";
import { Icon } from "~/components/ui/icon";
import type { SavedQuery } from "~/utils/api-types";
import { BookmarkIcon, CheckIcon, ChevronDownIcon } from "~/utils/icons";
import { VIEW_LABELS } from "~/utils/telemetry/labels";
const wp = useWorkspacePath();

// The saved queries, searchable, from the explorer's toolbar. The button names the query the page is on,
// marked once it has been changed; picking one opens it.
const props = defineProps<{ queries: SavedQuery[] | null; failed: boolean; active: SavedQuery | null; modified: boolean }>();
const emit = defineEmits<{ open: [query: SavedQuery]; retry: [] }>();

const open = ref(false);

const groups = computed(() => [
  {
    id: "saved",
    label: "Saved queries",
    items: (props.queries ?? []).map((query) => ({
      label: query.name,
      suffix: VIEW_LABELS[query.query.view],
      icon: query.id === props.active?.id ? CheckIcon : undefined,
      onSelect: () => {
        open.value = false;
        emit("open", query);
      },
    })),
  },
]);
</script>

<template>
  <UPopover v-model:open="open" :content="{ align: 'end', sideOffset: 6 }">
    <Button variant="secondary" size="sm" class="max-w-64">
      <Icon :icon="BookmarkIcon" />
      <span class="truncate">{{ active?.name ?? "Saved queries" }}</span>
      <span v-if="active && modified" class="size-1.5 shrink-0 rounded-full bg-(--ui-warning)" aria-label="Changed" />
      <Icon :icon="ChevronDownIcon" class="text-(--ui-text-dimmed)" />
    </Button>
    <template #content>
      <div class="flex w-80 flex-col">
        <div v-if="queries === null" class="flex flex-col gap-2 p-3">
          <template v-if="failed">
            <p class="text-sm text-(--ui-text-muted)">Loglane could not load the saved queries.</p>
            <Button variant="secondary" size="sm" @click="emit('retry')">Try again</Button>
          </template>
          <USkeleton v-for="n in 3" v-else :key="n" class="h-7 w-full rounded-md" />
        </div>
        <p v-else-if="queries.length === 0" class="p-3 text-sm text-(--ui-text-muted)">No saved queries yet. Press Save query to keep the query you are on.</p>
        <UCommandPalette v-else :groups="groups" placeholder="Search saved queries" class="max-h-80" />
        <NuxtLink :to="wp('/queries')" class="border-t border-(--ui-border) px-3 py-2 text-xs text-(--ui-text-muted) hover:text-(--ui-text)" @click="open = false">
          Manage saved queries
        </NuxtLink>
      </div>
    </template>
  </UPopover>
</template>
