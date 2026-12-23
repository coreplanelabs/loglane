<script setup lang="ts">
import { Badge } from "~/components/ui/badge";
import { Icon } from "~/components/ui/icon";
import { Layers01Icon, Timer02Icon } from "~/utils/icons";
import StatusText from "~/components/StatusText.vue";
import { logLevelMeta } from "~/utils/log-fields";
import { eventSummary, type TelemetryEvent } from "~/utils/telemetry/results";

const props = defineProps<{ event: TelemetryEvent }>();
const summary = computed(() => eventSummary(props.event));
</script>

<template>
  <div class="flex min-w-0 items-center gap-2 overflow-hidden">
    <template v-for="pill in summary.pills" :key="pill.kind">
      <StatusText v-if="pill.kind === 'level' && logLevelMeta(pill.text)" :meta="logLevelMeta(pill.text)!" class="shrink-0" />
      <Badge v-else class="shrink-0 font-mono" :title="pill.text">
        <Icon v-if="pill.kind === 'service'" :icon="Layers01Icon" />
        <Icon v-else-if="pill.kind === 'duration'" :icon="Timer02Icon" />
        <span class="max-w-48 truncate">{{ pill.text }}</span>
      </Badge>
    </template>
    <span class="min-w-0 truncate font-mono text-xs text-(--ui-text)" :title="summary.text">{{ summary.text }}</span>
  </div>
</template>
