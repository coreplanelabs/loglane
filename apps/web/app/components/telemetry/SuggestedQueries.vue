<script setup lang="ts">
import QueryCatalogModal from "~/components/telemetry/QueryCatalogModal.vue";
import SuggestedQueryCard from "~/components/telemetry/SuggestedQueryCard.vue";
import { Button } from "~/components/ui/button";
import type { ExplorerQuery, TimeRange } from "~/utils/telemetry/query";
import { CATALOG_QUERY_COUNT, FEATURED_QUERIES } from "~/utils/telemetry/query-catalog";

// A fresh Explorer page's results pane: starting points instead of a query nobody asked for. The six most
// useful run on any telemetry; the rest, by service (Redis, DynamoDB, Cloudflare Workers…), are a click away.
const props = defineProps<{ range: TimeRange }>();
const emit = defineEmits<{ run: [query: ExplorerQuery] }>();

const catalogOpen = ref(false);
</script>

<template>
  <section aria-labelledby="suggested-queries" class="mx-auto w-full max-w-5xl px-4 py-8 sm:px-8 sm:py-12">
    <h2 id="suggested-queries" class="text-sm font-medium text-(--ui-text-highlighted)">Start with a suggested query</h2>
    <p class="mt-0.5 text-xs text-(--ui-text-muted)">Or build your own in the query builder.</p>

    <ul class="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
      <li v-for="suggestion in FEATURED_QUERIES" :key="suggestion.id">
        <SuggestedQueryCard :suggestion="suggestion" @select="emit('run', suggestion.query(props.range))" />
      </li>
    </ul>

    <div class="mt-4 flex justify-center">
      <Button variant="secondary" size="sm" @click="catalogOpen = true">See all {{ CATALOG_QUERY_COUNT }} queries</Button>
    </div>

    <QueryCatalogModal v-model:open="catalogOpen" :range="range" @run="emit('run', $event)" />
  </section>
</template>
