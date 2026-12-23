<script setup lang="ts">
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";

// Asks for a name and an optional description: saving a query, renaming one, creating a dashboard.
const props = defineProps<{ title: string; submitLabel: string; initialName?: string; initialDescription?: string | null; busy?: boolean; placeholder?: string }>();
const emit = defineEmits<{ submit: [value: { name: string; description: string | null }] }>();
const open = defineModel<boolean>("open", { required: true });

const name = ref("");
const description = ref("");
const formId = `name-modal-${Math.random().toString(36).slice(2, 8)}`;

watch(open, (isOpen) => {
  if (!isOpen) return;
  name.value = props.initialName ?? "";
  description.value = props.initialDescription ?? "";
  // The dialog focuses its close button as it opens; the name is what people came to type.
  setTimeout(() => {
    const input = document.getElementById(`${formId}-name`) as HTMLInputElement | null;
    input?.focus();
    input?.select();
  }, 50);
});
function submit() {
  if (!name.value.trim()) return;
  emit("submit", { name: name.value.trim(), description: description.value.trim() || null });
}
</script>

<template>
  <UModal v-model:open="open" :title="title">
    <template #body>
      <form :id="formId" class="flex flex-col gap-3" @submit.prevent="submit">
        <div class="flex flex-col gap-1.5">
          <label class="text-xs font-medium text-(--ui-text-muted)" :for="`${formId}-name`">Name</label>
          <Input :id="`${formId}-name`" v-model="name" maxlength="120" autofocus :placeholder="placeholder" />
        </div>
        <div class="flex flex-col gap-1.5">
          <label class="text-xs font-medium text-(--ui-text-muted)" :for="`${formId}-description`">Description <span class="text-(--ui-text-dimmed)">(optional)</span></label>
          <UTextarea :id="`${formId}-description`" v-model="description" :maxlength="1000" :rows="2" autoresize class="w-full" />
        </div>
      </form>
    </template>
    <template #footer>
      <div class="flex w-full justify-end gap-2">
        <Button variant="secondary" @click="open = false">Cancel</Button>
        <Button type="submit" :form="formId" :loading="busy" :disabled="!name.trim()">{{ submitLabel }}</Button>
      </div>
    </template>
  </UModal>
</template>
