<script setup lang="ts">
import { Button } from "~/components/ui/button";
import { Icon } from "~/components/ui/icon";
import { TrashIcon } from "~/utils/icons";

// Takes the place of the preset tabs while rows are selected: the count, which clears the selection, the list's
// own bulk actions, then Delete. A list with nothing to delete leaves `deletable` off.
export type BulkAction = { label: string; icon?: string; onSelect: () => void };

const props = withDefaults(defineProps<{ selectedCount: number; loading?: boolean; deleteLabel?: string; deletable?: boolean; actions?: BulkAction[] }>(), {
  deleteLabel: "Delete",
  deletable: true,
  actions: () => [],
});
const emit = defineEmits<{ delete: []; clear: [] }>();
</script>

<template>
  <Transition
    enter-active-class="transition duration-150 ease-out"
    enter-from-class="opacity-0"
    enter-to-class="opacity-100"
    leave-active-class="transition duration-100 ease-in"
    leave-from-class="opacity-100"
    leave-to-class="opacity-0"
  >
    <div v-if="props.selectedCount > 0" class="flex items-center gap-1 pl-2.5">
      <UTooltip text="Clear selection">
        <Button variant="secondary" size="sm" class="text-(--ui-primary)" :aria-label="`Clear selection of ${props.selectedCount}`" @click="emit('clear')">
          <span class="font-mono tabular-nums">{{ props.selectedCount }}</span> selected
        </Button>
      </UTooltip>
      <Button v-for="action in props.actions" :key="action.label" variant="secondary" size="sm" :disabled="props.loading" @click="action.onSelect()">
        <Icon v-if="action.icon" :icon="action.icon" />{{ action.label }}
      </Button>
      <Button v-if="props.deletable" variant="secondary" size="sm" :loading="props.loading" @click="emit('delete')">
        <Icon :icon="TrashIcon" />{{ props.deleteLabel }} (<span class="font-mono tabular-nums">{{ props.selectedCount }}</span>)
      </Button>
    </div>
  </Transition>
</template>
