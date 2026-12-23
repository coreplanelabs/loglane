<script setup lang="ts">
import SpanLogo from "~/components/telemetry/results/trace/SpanLogo.vue";
import { Icon } from "~/components/ui/icon";
import { MAP_NODE_ICONS } from "~/utils/service-map";
import type { NodeType } from "~/utils/services-types";
import { languageLogo, mapNodeLogo } from "~/utils/telemetry/span-identity";

// What a service-map node is, as one small mark: a service's language logo (Node.js, Go…), a database's,
// queue's or outside host's product logo (Postgres, Kafka, Stripe…), else the Lucide icon of its type.
// Used wherever a node is named: the map's cards and hover lists, the service page's tables and breadcrumb.
const props = withDefaults(defineProps<{ type: NodeType; name: string; system?: string | null; language?: string | null; size?: "xs" | "sm" }>(), {
  system: null,
  language: null,
  size: "xs",
});
const logo = computed(() => languageLogo(props.language) ?? mapNodeLogo(props.type, props.name, props.system));
</script>

<template>
  <SpanLogo v-if="logo" :logo="logo" :size="size" />
  <Icon v-else :icon="MAP_NODE_ICONS[type] ?? MAP_NODE_ICONS.service" class="shrink-0 text-(--ui-text-muted)" :class="size === 'sm' ? 'size-4' : 'size-3.5'" />
</template>
