<script setup lang="ts">
import { Icon } from "~/components/ui/icon";
import type { ListFilterOption } from "~/utils/list-filters";

// A filter value's mark, drawn as the list's rows draw it: a colour dot or an icon.
defineProps<{ option: ListFilterOption }>();
</script>

<template>
  <span v-if="option.color" class="size-2.5 shrink-0 rounded-full ring-1 ring-black/10 ring-inset dark:ring-white/15" :style="{ backgroundColor: option.color }" aria-hidden="true" />
  <Icon v-else-if="option.icon" :icon="option.icon" class="size-3.5 shrink-0" :class="option.iconClass ?? 'text-(--ui-text-muted)'" />
</template>
