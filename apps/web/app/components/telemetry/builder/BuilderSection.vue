<script setup lang="ts">
import { Button } from "~/components/ui/button";
import { Icon } from "~/components/ui/icon";
import { useTelemetryBuilderContext } from "~/composables/telemetry/telemetryContext";
import { ChevronDownIcon, ChevronRightIcon, PlusIcon } from "~/utils/icons";

const props = withDefaults(defineProps<{ title: string; icon: string; tooltip: string; count: number; addable?: boolean; canAdd?: boolean }>(), { addable: true, canAdd: true });
const emit = defineEmits<{ add: [] }>();
const open = defineModel<boolean>("open", { default: true });
const readOnly = useTelemetryBuilderContext().readonly ?? false;

function add() {
  open.value = true;
  emit("add");
}
</script>

<template>
  <section class="border-t border-(--ui-border) first:border-t-0">
    <div class="flex h-9 items-center justify-between gap-2 pl-2 pr-1.5">
      <button type="button" class="flex min-w-0 items-center gap-1.5 rounded-md px-1 py-0.5 text-xs text-(--ui-text-muted) hover:text-(--ui-text)" :aria-expanded="open" @click="open = !open">
        <Icon :icon="open ? ChevronDownIcon : ChevronRightIcon" class="size-3.5" />
        <Icon :icon="icon" class="size-3.5 text-(--ui-text-dimmed)" />
        <UTooltip :text="tooltip" :content="{ side: 'right' }">
          <span class="font-medium underline decoration-dotted decoration-(--ui-text-dimmed) underline-offset-3">{{ title }}</span>
        </UTooltip>
        <span class="text-(--ui-text-dimmed) font-mono tabular-nums">{{ count }}</span>
      </button>
      <slot v-if="!readOnly" name="add" :add="add">
        <Button v-if="props.addable" variant="ghost" size="xs" class="text-(--ui-text-muted)" :disabled="!props.canAdd" @click="add">
          <Icon :icon="PlusIcon" />Add
        </Button>
      </slot>
    </div>
    <div v-if="open" class="flex flex-col gap-2 px-3 pb-3">
      <slot />
    </div>
  </section>
</template>
