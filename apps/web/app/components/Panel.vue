<script setup lang="ts">
import { Icon } from "~/components/ui/icon";

// A square section of a full-bleed page: no rounded corners, no shadow, no outer border of its own. The
// container it sits in draws the hairlines between panels (PanelGrid, PanelStack), so neighbours share one
// line. An optional header row (title, description, actions) sits over a hairline; the body is padded on the
// page gutter unless `flush` (a table, a chart that runs to the edges, a list of rows).
withDefaults(defineProps<{ title?: string; description?: string; icon?: string; flush?: boolean; as?: string }>(), {
  title: undefined,
  description: undefined,
  icon: undefined,
  flush: false,
  as: "section",
});
</script>

<template>
  <component :is="as" class="flex min-w-0 flex-col">
    <header v-if="title || $slots.header || $slots.actions" class="flex min-h-10 shrink-0 items-center justify-between gap-3 border-b border-(--ui-border) py-2 pr-1.5 pl-3 sm:pr-4.5 sm:pl-6">
      <slot name="header">
        <div class="flex min-w-0 items-center gap-2">
          <Icon v-if="icon" :icon="icon" class="size-4 shrink-0 text-(--ui-text-dimmed)" />
          <div class="min-w-0">
            <h2 class="truncate text-sm font-medium text-(--ui-text-highlighted)">{{ title }}</h2>
            <p v-if="description" class="truncate text-xs text-(--ui-text-muted)">{{ description }}</p>
          </div>
        </div>
      </slot>
      <div v-if="$slots.actions" class="flex shrink-0 items-center gap-1">
        <slot name="actions" />
      </div>
    </header>
    <div class="min-h-0 min-w-0 flex-1" :class="!flush && 'px-3 py-4 sm:px-6'">
      <slot />
    </div>
  </component>
</template>
