<script setup lang="ts">
import { zoneLabel } from "~/utils/timezone";
import { formatTimestamp, zonedTime } from "~/utils/telemetry/results";
import { absoluteTime, relativeTime } from "~/utils/time";

// Every timestamp the UI shows goes through here, so each one has the same hover card: local time, UTC,
// ISO and UNIX, and how long ago. It reads in the zone the page shows (utils/timezone.ts, set in the
// timeframe picker). `format` picks how it reads inline:
//   datetime  "Dec 7, 13:36:23"          (the default)
//   time      "13:36:23"
//   precise   "13:36:23.042"             (with milliseconds)
//   absolute  "Dec 7, 2026, 13:36 PST"
//   relative  "3 minutes ago"            (kept fresh)
defineOptions({ inheritAttrs: false });
const props = withDefaults(
  defineProps<{
    date: Date | string | number | null | undefined;
    format?: "datetime" | "time" | "precise" | "absolute" | "relative";
    action?: string;
    suffix?: string;
    // Names the zone after the time: "Dec 7, 13:36:23 (PST)".
    withZone?: boolean;
  }>(),
  {
    format: "datetime",
    action: "",
    suffix: "",
    withZone: false,
  },
);

const ms = computed(() => {
  if (props.date === null || props.date === undefined) return null;
  const value = props.date instanceof Date ? props.date.getTime() : typeof props.date === "number" ? props.date : new Date(props.date).getTime();
  return Number.isFinite(value) ? value : null;
});

// Relative times are refreshed every 30 seconds, so "just now" does not stay on screen for an hour.
const now = ref(Date.now());
let timer: ReturnType<typeof setInterval> | undefined;
onMounted(() => {
  if (props.format === "relative") timer = setInterval(() => (now.value = Date.now()), 30_000);
});
onBeforeUnmount(() => timer && clearInterval(timer));

const text = computed(() => {
  if (ms.value === null) return "-";
  if (props.format === "time") return zonedTime(ms.value);
  // Span times can carry sub-millisecond fractions (OTLP nanoseconds); the label shows whole milliseconds.
  if (props.format === "precise") {
    const whole = Math.floor(ms.value);
    return `${zonedTime(whole)}.${String(((whole % 1000) + 1000) % 1000).padStart(3, "0")}`;
  }
  if (props.format === "absolute") return absoluteTime(ms.value);
  if (props.format === "relative") return relativeTime(ms.value, now.value);
  return formatTimestamp(ms.value);
});
const iso = computed(() => (ms.value === null ? undefined : new Date(ms.value).toISOString()));
</script>

<template>
  <span class="inline-block w-fit" v-bind="$attrs">
    <DateTimePopover v-if="ms !== null" :date="ms" :action="action">
      <time :datetime="iso" class="tabular-nums">{{ text }}{{ withZone ? ` (${zoneLabel(ms)})` : "" }}{{ suffix }}</time>
    </DateTimePopover>
    <span v-else>-</span>
  </span>
</template>
