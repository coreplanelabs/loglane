<script setup lang="ts">
// Hovering a timestamp shows it in the viewer's time zone, in UTC and as a UNIX timestamp, with how long
// ago it was; a click on a row copies it.
const props = defineProps<{ date: Date | string | number; action?: string }>();
const toast = useToast();

const dateObject = computed(() => (props.date instanceof Date ? props.date : new Date(props.date)));
const valid = computed(() => !Number.isNaN(dateObject.value.getTime()));
const userTimezone = Intl.DateTimeFormat().resolvedOptions().timeZone;

const formatIn = (timeZone: string) =>
  dateObject.value.toLocaleString("en-US", { timeZone, year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", second: "2-digit", hour12: true });
const localDateTime = computed(() => (valid.value ? formatIn(userTimezone) : ""));
const utcDateTime = computed(() => (valid.value ? formatIn("UTC") : ""));
const isoDateTime = computed(() => (valid.value ? dateObject.value.toISOString() : ""));
const unixTimestamp = computed(() => (valid.value ? (dateObject.value.getTime() / 1000).toFixed(3) : ""));

// "2 hours, 5 minutes ago": up to three units, like the console.
const relative = computed(() => {
  const diff = Math.abs(Date.now() - dateObject.value.getTime());
  const future = dateObject.value.getTime() > Date.now();
  const seconds = Math.floor(diff / 1000);
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);
  const months = Math.floor(days / 30);
  const years = Math.floor(days / 365);
  const units: Array<[number, string]> = [
    [years, "year"],
    [months % 12, "month"],
    [days % 30, "day"],
    [hours % 24, "hour"],
    [minutes % 60, "minute"],
    [seconds % 60, "second"],
  ];
  const parts = units
    .filter(([count]) => count > 0)
    .slice(0, 3)
    .map(([count, unit]) => `${count} ${unit}${count > 1 ? "s" : ""}`);
  if (parts.length === 0) return "just now";
  return future ? `in ${parts.join(", ")}` : `${parts.join(", ")} ago`;
});

const rows = computed(() => [
  { label: userTimezone.replace(/_/g, " "), value: localDateTime.value, mono: false },
  { label: "UTC", value: utcDateTime.value, mono: false },
  { label: "ISO 8601", value: isoDateTime.value, mono: true },
  { label: "UNIX Timestamp", value: unixTimestamp.value, mono: true },
]);

async function copy(text: string) {
  await navigator.clipboard.writeText(text);
  toast.add({ title: "Copied to clipboard" });
}
</script>

<template>
  <UPopover v-if="valid" mode="hover" :open-delay="200" :close-delay="100">
    <slot />
    <template #content>
      <div class="w-fit space-y-2 px-3 py-2">
        <div class="text-sm font-semibold text-(--ui-text-muted)">{{ action ? `${action} ${relative}` : relative }}</div>
        <table class="w-full text-sm">
          <tbody>
            <tr v-for="row in rows" :key="row.label" class="cursor-pointer transition-colors hover:bg-(--ui-bg-elevated)/50" @click="copy(row.value)">
              <td class="py-0.5 pr-8 text-(--ui-text-muted)">{{ row.label }}</td>
              <td class="py-0.5 text-right text-(--ui-text)" :class="row.mono ? 'font-mono' : 'tabular-nums'">{{ row.value }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </template>
  </UPopover>
  <slot v-else />
</template>
