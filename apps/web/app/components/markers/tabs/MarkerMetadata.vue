<script setup lang="ts">
import JsonObject from "~/components/JsonObject.vue";
import { Icon } from "~/components/ui/icon";
import { BracesIcon } from "~/utils/icons";
import type { Marker } from "~/utils/markers-types";

// The marker's free-form metadata as JSON, with the viewer's search and copy.
const props = defineProps<{ marker: Marker; gutter: string }>();
const hasMetadata = computed(() => !!props.marker.metadata && Object.keys(props.marker.metadata).length > 0);
</script>

<template>
  <section class="py-4" :class="gutter" aria-label="Metadata">
    <JsonObject v-if="hasMetadata && marker.metadata" :data="marker.metadata" />
    <div v-else class="flex flex-col items-center gap-2 py-10 text-center">
      <Icon :icon="BracesIcon" class="size-5 text-(--ui-text-dimmed)" />
      <p class="text-sm text-(--ui-text-muted)">No metadata on this marker.</p>
      <p class="text-xs text-(--ui-text-dimmed)">Send a <code class="font-mono">metadata</code> object (or <code class="font-mono">--meta key=value</code> from the CLI) for anything else worth keeping.</p>
    </div>
  </section>
</template>
