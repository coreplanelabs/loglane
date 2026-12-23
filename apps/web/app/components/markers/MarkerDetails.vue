<script setup lang="ts">
import MarkerChanges from "~/components/markers/tabs/MarkerChanges.vue";
import MarkerImpact from "~/components/markers/tabs/MarkerImpact.vue";
import MarkerMetadata from "~/components/markers/tabs/MarkerMetadata.vue";
import MarkerOverview from "~/components/markers/tabs/MarkerOverview.vue";
import MarkerRelated from "~/components/markers/tabs/MarkerRelated.vue";
import { Icon } from "~/components/ui/icon";
import { Tabs, TabsList, TabsTrigger } from "~/components/ui/tabs";
import { ActivityIcon, BracesIcon, GitCompareIcon, InfoIcon, Link01Icon } from "~/utils/icons";
import { MARKER_TABS, type Marker, type MarkerTab } from "~/utils/markers-types";

// A marker in full, in tabs: the right-hand panel and the marker's own page both draw this. `page` puts the
// content on the page gutter instead of the panel's. A tab is mounted the first time it is opened and kept
// after, so going back to it does not run its queries again; each tab reloads when the marker changes.
const props = defineProps<{ marker: Marker; page?: boolean }>();
const emit = defineEmits<{ select: [marker: Marker] }>();
const tab = defineModel<MarkerTab>("tab", { default: "overview" });

const TAB_META: Record<MarkerTab, { label: string; icon: string }> = {
  overview: { label: "Overview", icon: InfoIcon },
  impact: { label: "Impact", icon: ActivityIcon },
  changes: { label: "Changes", icon: GitCompareIcon },
  related: { label: "Related", icon: Link01Icon },
  metadata: { label: "Metadata", icon: BracesIcon },
};

const gutter = computed(() => (props.page ? "px-3 sm:px-6" : "px-4 sm:px-5"));
const opened = ref(new Set<MarkerTab>([tab.value]));
watch(tab, (value) => opened.value.add(value));
</script>

<template>
  <div class="flex flex-col">
    <div class="overflow-x-auto border-b border-(--ui-border) py-2" :class="gutter">
      <Tabs v-model="tab">
        <TabsList>
          <TabsTrigger v-for="value in MARKER_TABS" :key="value" :value="value"><Icon :icon="TAB_META[value].icon" />{{ TAB_META[value].label }}</TabsTrigger>
        </TabsList>
      </Tabs>
    </div>
    <MarkerOverview v-if="opened.has('overview')" v-show="tab === 'overview'" :marker="marker" :gutter="gutter" />
    <MarkerImpact v-if="opened.has('impact')" v-show="tab === 'impact'" :marker="marker" :gutter="gutter" />
    <MarkerChanges v-if="opened.has('changes')" v-show="tab === 'changes'" :marker="marker" :gutter="gutter" @select="emit('select', $event)" />
    <MarkerRelated v-if="opened.has('related')" v-show="tab === 'related'" :marker="marker" :gutter="gutter" @select="emit('select', $event)" />
    <MarkerMetadata v-if="opened.has('metadata')" v-show="tab === 'metadata'" :marker="marker" :gutter="gutter" />
  </div>
</template>
