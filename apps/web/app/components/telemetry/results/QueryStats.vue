<script setup lang="ts">
import Quantity from "~/components/Quantity.vue";
import { DatabaseIcon, Timer02Icon } from "~/utils/icons";
import { formatDuration, formatRows, type TelemetryQueryResult } from "~/utils/telemetry/results";

// The last run's cost, quiet beside the result tabs: how long it took and how many rows it read.
defineProps<{ statistics: TelemetryQueryResult["statistics"] }>();
</script>

<template>
  <p class="flex items-center gap-3 text-xs text-(--ui-text-dimmed)">
    <MetaItem :icon="Timer02Icon">Ran in <Quantity class="font-mono text-(--ui-text-muted)" :text="formatDuration(statistics.elapsed)" /></MetaItem>
    <MetaItem :icon="DatabaseIcon">Examined <span class="font-mono tabular-nums text-(--ui-text-muted)">{{ formatRows(statistics.rows_read) }}</span> rows</MetaItem>
  </p>
</template>
