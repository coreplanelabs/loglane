<script setup lang="ts">
import { Button } from "~/components/ui/button";

// Asks before something that cannot be undone, such as deleting a rule.
defineProps<{ title: string; description: string; confirmLabel: string; busy?: boolean }>();
const emit = defineEmits<{ confirm: [] }>();
const open = defineModel<boolean>("open", { required: true });
</script>

<template>
  <UModal v-model:open="open" :title="title" :description="description">
    <template #footer>
      <div class="flex w-full justify-end gap-2">
        <Button variant="secondary" @click="open = false">Cancel</Button>
        <Button variant="destructive" :loading="busy" @click="emit('confirm')">{{ confirmLabel }}</Button>
      </div>
    </template>
  </UModal>
</template>
