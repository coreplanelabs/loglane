<script setup lang="ts">
import { Button } from "~/components/ui/button";
import { AlertCircleIcon } from "~/utils/icons";

// Confirms a bulk delete. The list runs the deletes on confirm and closes the modal when they are done;
// `detail` says what else goes with the rows, or what stays.
const open = defineModel<boolean>({ required: true });
const props = withDefaults(defineProps<{ count: number; one: string; many: string; loading?: boolean; detail?: string; actionLabel?: string }>(), {
  loading: false,
  detail: "This cannot be undone.",
  actionLabel: "Delete",
});
const emit = defineEmits<{ confirm: [] }>();
const noun = computed(() => (props.count === 1 ? props.one : props.many));
</script>

<template>
  <UModal v-model:open="open" :title="`${actionLabel} ${count} ${noun}?`" :icon="AlertCircleIcon">
    <template #body>
      <p class="text-sm text-(--ui-text-muted)">{{ detail }}</p>
    </template>
    <template #footer>
      <div class="flex w-full justify-end gap-2">
        <Button variant="secondary" :disabled="loading" @click="open = false">Cancel</Button>
        <Button variant="destructive" :loading="loading" @click="emit('confirm')">{{ actionLabel }} <span class="font-mono tabular-nums">{{ count }}</span> {{ noun }}</Button>
      </div>
    </template>
  </UModal>
</template>
