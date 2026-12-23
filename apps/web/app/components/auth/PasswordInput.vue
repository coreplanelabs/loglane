<script setup lang="ts">
import { Icon } from "~/components/ui/icon";
import { Input } from "~/components/ui/input";
import { EyeIcon, EyeOffIcon } from "~/utils/icons";

// A password field with a button to show what was typed. Attributes go to the field.
defineOptions({ inheritAttrs: false });
const model = defineModel<string>({ required: true });
const shown = ref(false);
</script>

<template>
  <span class="relative block">
    <Input v-model="model" v-bind="$attrs" :type="shown ? 'text' : 'password'" class="w-full pr-9" />
    <button
      type="button"
      class="absolute inset-y-0 right-0 grid w-9 place-items-center text-(--ui-text-dimmed) hover:text-(--ui-text-highlighted)"
      :aria-label="shown ? 'Hide password' : 'Show password'"
      @click="shown = !shown"
    >
      <Icon :icon="shown ? EyeOffIcon : EyeIcon" class="size-4" />
    </button>
  </span>
</template>
