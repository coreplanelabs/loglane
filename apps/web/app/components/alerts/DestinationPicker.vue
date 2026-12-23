<script setup lang="ts">
import { type Destination, DESTINATION_TYPE_ICONS } from "~/utils/alerts-types";
const wp = useWorkspacePath();

// Chooses where a rule or heartbeat sends its notifications.
const props = defineProps<{ destinations: Destination[] | null }>();
const model = defineModel<string[]>({ required: true });

const items = computed(() =>
  (props.destinations ?? []).map((destination) => ({
    label: destination.enabled ? destination.name : `${destination.name} (disabled)`,
    value: destination.id,
    icon: DESTINATION_TYPE_ICONS[destination.type],
  })),
);
</script>

<template>
  <div class="flex flex-col gap-1.5">
    <USelectMenu
      v-model="model"
      :items="items"
      value-key="value"
      multiple
      :loading="destinations === null"
      placeholder="No notifications"
      class="w-full"
      :search-input="{ placeholder: 'Search destinations' }"
    />
    <p v-if="destinations && destinations.length === 0" class="text-xs text-(--ui-text-muted)">
      No destinations yet. <NuxtLink :to="wp('/settings/destinations')" class="underline">Add one</NuxtLink> to be notified; incidents still open without one.
    </p>
  </div>
</template>
