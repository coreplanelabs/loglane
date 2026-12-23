<script setup lang="ts">
import { Button } from "~/components/ui/button";
import TraceDiagram from "./TraceDiagram.vue";
import TraceSkeleton from "./TraceSkeleton.vue";
import TraceWaterfall from "./TraceWaterfall.vue";
import type { TelemetryEvent } from "~/utils/telemetry/results";
import { buildWaterfall } from "~/utils/telemetry/trace-waterfall";

const props = defineProps<{ events: TelemetryEvent[]; loading: boolean; failed: boolean; truncated: boolean; view: "timeline" | "diagram"; fill?: boolean }>();
defineEmits<{ retry: [] }>();

const waterfall = computed(() => buildWaterfall(props.events));
</script>

<template>
  <TraceSkeleton v-if="loading && !waterfall.spans.length" />
  <div v-else-if="failed" class="flex items-center gap-3 px-2 py-6 text-xs text-(--ui-text-muted)">
    <span>Loglane could not load the spans of this trace.</span>
    <Button variant="secondary" size="sm" @click="$emit('retry')">Try again</Button>
  </div>
  <p v-else-if="!waterfall.spans.length" class="px-2 py-6 text-xs text-(--ui-text-muted)">This trace has no spans in the telemetry lake yet. New spans show here a few minutes after they arrive.</p>
  <template v-else>
    <TraceWaterfall v-if="view === 'timeline'" :waterfall="waterfall" />
    <TraceDiagram v-else :waterfall="waterfall" :fill="fill" />
    <p v-if="truncated" class="px-2 text-xs text-(--ui-text-muted)">This trace has more than 2,000 events. Loglane shows the first 2,000.</p>
  </template>
</template>
