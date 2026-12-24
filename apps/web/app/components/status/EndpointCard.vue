<script setup lang="ts">
import CheckBars from "~/components/status/CheckBars.vue";
import StatusText from "~/components/StatusText.vue";
import { type Endpoint, ENDPOINT_STATUS_META, endpointState, formatUptime } from "~/utils/alerts-types";
import { relativeTime } from "~/utils/time";

// One endpoint on the Status page. The whole card opens it.
const props = defineProps<{ endpoint: Endpoint; now: number }>();
defineEmits<{ open: [] }>();

const host = computed(() => {
  try {
    return new URL(props.endpoint.url).host;
  } catch {
    return props.endpoint.url;
  }
});
const average = computed(() => {
  const answered = props.endpoint.results.filter((result) => result.status > 0);
  return answered.length ? Math.round(answered.reduce((sum, result) => sum + result.responseTimeMs, 0) / answered.length) : null;
});
</script>

<template>
  <article class="relative flex min-w-0 flex-col gap-4 bg-(--ui-bg) p-4 transition-colors hover:bg-(--ui-bg-elevated)/40 sm:px-6" :class="!endpoint.enabled && 'opacity-60'">
    <div class="flex min-w-0 items-start justify-between gap-3">
      <div class="min-w-0">
        <h3 class="truncate text-sm font-medium text-(--ui-text-highlighted)">
          <button type="button" class="max-w-full truncate outline-none after:absolute after:inset-0 focus-visible:after:outline-2 focus-visible:after:-outline-offset-2" @click="$emit('open')">{{ endpoint.name }}</button>
        </h3>
        <p class="truncate text-xs text-(--ui-text-muted)">{{ host }}</p>
      </div>
      <StatusText :meta="ENDPOINT_STATUS_META[endpointState(endpoint)]" class="relative z-10" />
    </div>
    <div class="flex flex-col gap-1.5">
      <p class="flex justify-between text-xs text-(--ui-text-muted) tabular-nums">
        <span>{{ formatUptime(endpoint.uptime.day) }} <span class="text-(--ui-text-dimmed)">24 h uptime</span></span>
        <span v-if="average !== null">~{{ average }} ms</span>
      </p>
      <CheckBars :results="endpoint.results" class="relative z-10" @click="$emit('open')" />
      <p class="flex justify-between text-xs text-(--ui-text-dimmed)">
        <span>{{ endpoint.results[0] ? relativeTime(endpoint.results[0].at, now) : "" }}</span>
        <span>{{ endpoint.lastCheckedAt ? relativeTime(endpoint.lastCheckedAt, now) : "No checks yet" }}</span>
      </p>
    </div>
  </article>
</template>
