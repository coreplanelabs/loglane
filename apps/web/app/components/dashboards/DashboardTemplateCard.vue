<script setup lang="ts">
import { Logo } from "@loglane/logos";
import { Button } from "~/components/ui/button";
import { Icon } from "~/components/ui/icon";
import { PlusIcon } from "~/utils/icons";
import type { DashboardTemplate } from "~/utils/telemetry/dashboard-templates";
import DashboardSketch from "./DashboardSketch.vue";

// A dashboard template: the sketch of the dashboard it makes, the service's logo and name, what it shows, and
// Add dashboard, which saves it as a dashboard of the workspace's own.
const props = defineProps<{ template: DashboardTemplate; busy?: boolean; disabled?: boolean }>();
const emit = defineEmits<{ add: [] }>();

// The sketch draws widgets by id; a template's have none until it is saved.
const widgets = computed(() => props.template.widgets.map((widget, index) => ({ ...widget, id: `${props.template.id}:${index}` })));
</script>

<template>
  <article class="flex h-full flex-col overflow-hidden rounded-lg border border-(--ui-border) bg-(--ui-bg)">
    <div class="relative h-36 overflow-hidden border-b border-(--ui-border) bg-(--ui-bg-muted) p-3" aria-hidden="true">
      <DashboardSketch :seed="`template:${template.id}`" :widgets="widgets" />
      <div class="pointer-events-none absolute inset-x-0 bottom-0 h-6 bg-linear-to-t from-(--ui-bg-muted) to-transparent" />
    </div>
    <div class="flex flex-1 flex-col gap-3 px-3 py-2.5">
      <div class="flex min-w-0 flex-col gap-0.5">
        <h3 class="flex items-center gap-2 text-sm font-medium text-(--ui-text-highlighted)">
          <template v-if="template.logo">
            <Logo :name="template.logo" class="size-4 shrink-0" :class="template.darkLogo && 'dark:hidden'" />
            <Logo v-if="template.darkLogo" :name="template.darkLogo" class="hidden size-4 shrink-0 dark:block" />
          </template>
          <Icon v-else :icon="template.icon" class="size-4 shrink-0 text-(--ui-text-muted)" />
          <span class="truncate">{{ template.name }}</span>
        </h3>
        <p class="line-clamp-2 text-xs text-(--ui-text-muted)">{{ template.description }}</p>
      </div>
      <div class="mt-auto flex items-center justify-between gap-2">
        <span class="text-xs text-(--ui-text-dimmed)">{{ template.widgets.length }} widgets</span>
        <Button variant="secondary" size="sm" :loading="busy" :disabled="disabled" @click="emit('add')"><Icon :icon="PlusIcon" />Add dashboard</Button>
      </div>
    </div>
  </article>
</template>
