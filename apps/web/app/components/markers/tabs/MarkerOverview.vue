<script setup lang="ts">
import Quantity from "~/components/Quantity.vue";
import StatusText from "~/components/StatusText.vue";
import MarkerFact from "~/components/markers/MarkerFact.vue";
import MarkerType from "~/components/markers/MarkerType.vue";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Icon } from "~/components/ui/icon";
import {
  ArrowUpRight01Icon,
  CalendarIcon,
  Clock01Icon,
  GitCommitIcon,
  GlobeIcon,
  HistoryIcon,
  PackageIcon,
  ServerIcon,
  TagIcon,
  Timer02Icon,
  UserIcon,
  WorkflowIcon,
} from "~/utils/icons";
import { commitUrl, formatSpan, type Marker, markerStatusMeta, shortSha } from "~/utils/markers-types";
const wp = useWorkspacePath();

// The facts of a marker as a hairline grid (only the ones it has), then its description, links and tags.
const props = defineProps<{ marker: Marker; gutter: string }>();

const status = computed(() => markerStatusMeta(props.marker.status));
const commitLink = computed(() => commitUrl(props.marker.repository, props.marker.commit));
const legacyConsole = computed(() => props.marker.createdBy === "ui");
</script>

<template>
  <div class="flex flex-col">
    <div class="@container border-b border-(--ui-border) py-4" :class="gutter">
      <dl class="grid grid-cols-2 gap-x-6 gap-y-4 @lg:grid-cols-3 @4xl:grid-cols-4">
        <MarkerFact label="Type" :gutter="gutter"><MarkerType :type="marker.type" /></MarkerFact>
        <MarkerFact label="Service" :icon="ServerIcon" :gutter="gutter">
          <NuxtLink v-if="marker.service" :to="wp(`/services/${encodeURIComponent(marker.service)}`)" class="font-mono hover:underline">{{ marker.service }}</NuxtLink>
          <span v-else class="text-(--ui-text-muted)">All services</span>
        </MarkerFact>
        <MarkerFact v-if="marker.environment" label="Environment" :icon="GlobeIcon" :gutter="gutter"><span class="font-mono">{{ marker.environment }}</span></MarkerFact>
        <MarkerFact v-if="marker.release" label="Release" :icon="PackageIcon" :gutter="gutter"><span class="font-mono">{{ marker.release }}</span></MarkerFact>
        <MarkerFact v-if="status" label="Status" :gutter="gutter"><StatusText :meta="status" /></MarkerFact>
        <MarkerFact :label="marker.endTime === null ? 'Time' : 'From'" :icon="CalendarIcon" :gutter="gutter">
          <span class="font-mono tabular-nums"><Timestamp :date="marker.startTime" format="absolute" /></span>
        </MarkerFact>
        <template v-if="marker.endTime !== null">
          <MarkerFact label="To" :icon="CalendarIcon" :gutter="gutter"><span class="font-mono tabular-nums"><Timestamp :date="marker.endTime" format="absolute" /></span></MarkerFact>
          <MarkerFact label="Duration" :icon="Timer02Icon" :gutter="gutter"><Quantity class="font-mono" :text="formatSpan(marker.endTime - marker.startTime)" /></MarkerFact>
        </template>
        <MarkerFact v-if="marker.commit" label="Commit" :icon="GitCommitIcon" :gutter="gutter">
          <a v-if="commitLink" :href="commitLink" target="_blank" rel="noopener noreferrer" class="font-mono hover:underline">{{ shortSha(marker.commit) }}</a>
          <span v-else class="font-mono">{{ shortSha(marker.commit) }}</span>
        </MarkerFact>
        <MarkerFact v-if="marker.author" label="Author" :icon="UserIcon" :gutter="gutter">{{ marker.author }}</MarkerFact>
        <MarkerFact v-if="marker.source" label="Source" :icon="WorkflowIcon" :gutter="gutter"><span class="font-mono">{{ marker.source }}</span></MarkerFact>
        <MarkerFact label="Created by" :icon="Clock01Icon" :gutter="gutter">
          <span class="inline-flex items-center gap-1"><template v-if="legacyConsole">Console</template><PersonName v-else :user-id="marker.createdBy" :avatar="false" />, <Timestamp :date="marker.createdAt" format="relative" /></span>
        </MarkerFact>
        <MarkerFact v-if="marker.updatedAt !== marker.createdAt" label="Last changed" :icon="HistoryIcon" :gutter="gutter"><Timestamp :date="marker.updatedAt" format="relative" /></MarkerFact>
      </dl>
    </div>

    <section class="flex flex-col gap-3 border-b border-(--ui-border) py-4" :class="gutter" aria-label="Description">
      <p v-if="marker.description" class="whitespace-pre-wrap text-sm text-(--ui-text)">{{ marker.description }}</p>
      <p v-else class="text-sm text-(--ui-text-dimmed)">No description</p>
      <div v-if="marker.tags.length" class="flex flex-wrap gap-1.5" aria-label="Tags">
        <Badge v-for="tag in marker.tags" :key="tag"><Icon :icon="TagIcon" />{{ tag }}</Badge>
      </div>
      <div v-if="marker.url || commitLink" class="flex flex-wrap gap-2">
        <Button v-if="marker.url" as="a" :href="marker.url" target="_blank" rel="noopener noreferrer" variant="secondary" size="sm" class="max-w-full">
          <Icon :icon="ArrowUpRight01Icon" /><span class="truncate">Open link</span>
        </Button>
        <Button v-if="commitLink && marker.commit" as="a" :href="commitLink" target="_blank" rel="noopener noreferrer" variant="secondary" size="sm">
          <Icon :icon="GitCommitIcon" />Commit <span class="font-mono">{{ shortSha(marker.commit) }}</span>
        </Button>
      </div>
      <p v-if="marker.url" class="truncate text-xs text-(--ui-text-muted)">{{ marker.url }}</p>
    </section>
  </div>
</template>
