<script setup lang="ts">
import { TABLE_GUTTER } from "~/utils/table-rows";

// A page's header, folded into the breadcrumb bar: the bar already names the page, so the title is only a
// heading for screen readers, the description and `meta` slot sit after the crumbs, and the `actions` slot
// joins the bar's right end. Only `below` (tabs or controls for the page) takes room in the page, on the
// same gutter as a list's toolbar (TABLE_GUTTER.band); `bordered` draws a hairline under it.
// The description keeps to one line, cut with an ellipsis (its full text on hover).
withDefaults(defineProps<{ title: string; description?: string; bordered?: boolean }>(), { description: undefined, bordered: false });
</script>

<template>
  <h1 class="sr-only">{{ title }}</h1>
  <Teleport v-if="description || $slots.meta" to="#breadcrumb-description" defer>
    <span v-if="description" class="min-w-0 truncate" :title="description">{{ description }}</span>
    <span v-if="$slots.meta" class="flex shrink-0 items-center gap-x-3"><slot name="meta" /></span>
  </Teleport>
  <Teleport v-if="$slots.actions" to="#breadcrumb-actions" defer>
    <slot name="actions" />
  </Teleport>
  <div v-if="$slots.below" class="shrink-0 py-2" :class="[TABLE_GUTTER.band, bordered && 'border-b border-(--ui-border)']">
    <slot name="below" />
  </div>
</template>
