<script setup lang="ts">
import { Button } from "~/components/ui/button";
import { useConfirm } from "~/composables/useConfirm";

// Draws the dialog useConfirm asks for. Closing it any other way (Escape, the overlay) counts as Cancel.
const { pending, settle } = useConfirm();
const open = computed({
  get: () => pending.value !== null,
  set: (value: boolean) => {
    if (!value) settle(false);
  },
});
</script>

<template>
  <UModal v-model:open="open" :title="pending?.title ?? ''" :description="pending?.description" :icon="pending?.icon">
    <template #footer>
      <div class="flex w-full justify-end gap-2">
        <Button variant="secondary" @click="settle(false)">{{ pending?.cancelLabel ?? "Cancel" }}</Button>
        <Button :variant="pending?.destructive ? 'destructive' : 'default'" @click="settle(true)">{{ pending?.confirmLabel ?? "Confirm" }}</Button>
      </div>
    </template>
  </UModal>
</template>
