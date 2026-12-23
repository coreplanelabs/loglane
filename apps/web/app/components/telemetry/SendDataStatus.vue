<script setup lang="ts">
import { Button } from "~/components/ui/button";
import { Icon } from "~/components/ui/icon";
import { CheckmarkCircle02Icon, LoaderCircleIcon } from "~/utils/icons";
import type { SendDataSession } from "~/composables/telemetry/useSendDataSession";
const wp = useWorkspacePath();

defineProps<{ session: SendDataSession }>();
defineEmits<{ leave: [] }>();
</script>

<template>
  <div class="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
    <p class="flex min-w-0 flex-1 basis-56 items-center gap-2 text-sm" role="status" aria-live="polite">
      <template v-if="session.status.state === 'received'">
        <Icon :icon="CheckmarkCircle02Icon" class="shrink-0 text-(--ui-success)" />
        <span class="text-(--ui-text)">{{ session.status.text }}</span>
      </template>
      <template v-else>
        <Icon :icon="LoaderCircleIcon" class="shrink-0 animate-spin text-(--ui-text-dimmed)" />
        <span class="text-(--ui-text-muted)">{{ session.status.state === "storing" ? session.status.text : "Waiting for events…" }}</span>
      </template>
    </p>
    <Button v-if="session.testTraceLink" variant="ghost" size="sm" as-child>
      <NuxtLink :to="wp(session.testTraceLink)" @click="$emit('leave')">View the trace</NuxtLink>
    </Button>
  </div>
</template>
