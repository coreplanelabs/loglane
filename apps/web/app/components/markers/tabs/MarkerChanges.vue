<script setup lang="ts">
import Quantity from "~/components/Quantity.vue";
import MarkerFact from "~/components/markers/MarkerFact.vue";
import MarkerType from "~/components/markers/MarkerType.vue";
import StatusText from "~/components/StatusText.vue";
import { Button } from "~/components/ui/button";
import { Icon } from "~/components/ui/icon";
import { useMarkersApi } from "~/composables/api/markers";
import { getApiError } from "~/utils/api-types";
import { AlertCircleIcon, FolderIcon, GitBranchIcon, GitCommitIcon, GitCompareIcon, HistoryIcon, PackageIcon } from "~/utils/icons";
import { commitUrl, compareUrl, type Marker, formatSpan, markerStatusMeta, refUrl, repositoryWebUrl, shortSha } from "~/utils/markers-types";

// What the marker shipped (repository, ref, commit, release) and how it differs from the previous marker of
// the same service and environment: its release and commit, how long ago, and a compare link.
const props = defineProps<{ marker: Marker; gutter: string }>();
const emit = defineEmits<{ select: [marker: Marker] }>();

const api = useMarkersApi();
// undefined while loading, null when there is no earlier marker.
const previous = ref<Marker | null | undefined>(undefined);
const error = ref<string | null>(null);
let runId = 0;
watch(
  () => [props.marker.id, props.marker.service, props.marker.environment, props.marker.startTime],
  async () => {
    const id = ++runId;
    previous.value = undefined;
    error.value = null;
    try {
      const found = await api.previous(props.marker.id);
      if (id === runId) previous.value = found;
    } catch (cause) {
      if (id === runId) error.value = getApiError("The previous marker did not load.", cause).message;
    }
  },
  { immediate: true },
);

const repoUrl = computed(() => repositoryWebUrl(props.marker.repository));
const commitLink = computed(() => commitUrl(props.marker.repository, props.marker.commit));
const refLink = computed(() => refUrl(props.marker.repository, props.marker.ref));
const hasChange = computed(() => !!(props.marker.repository || props.marker.commit || props.marker.ref || props.marker.release));

const compare = computed(() => compareUrl(props.marker.repository, previous.value?.commit, props.marker.commit));
const previousCommitLink = computed(() => commitUrl(previous.value?.repository ?? props.marker.repository, previous.value?.commit));
const previousStatus = computed(() => markerStatusMeta(previous.value?.status ?? null));
const scope = computed(() => [props.marker.service ?? "all services", props.marker.environment].filter(Boolean).join(" in "));
</script>

<template>
  <div class="flex flex-col">
    <div v-if="hasChange" class="@container border-b border-(--ui-border) py-4" :class="gutter">
      <dl class="grid grid-cols-2 gap-x-6 gap-y-4 @lg:grid-cols-4">
        <MarkerFact label="Repository" :icon="FolderIcon" :gutter="gutter">
          <a v-if="repoUrl && marker.repository" :href="repoUrl" target="_blank" rel="noopener noreferrer" class="font-mono hover:underline">{{ marker.repository }}</a>
          <span v-else-if="marker.repository" class="font-mono">{{ marker.repository }}</span>
          <span v-else class="text-(--ui-text-dimmed)">—</span>
        </MarkerFact>
        <MarkerFact label="Ref" :icon="GitBranchIcon" :gutter="gutter">
          <a v-if="refLink && marker.ref" :href="refLink" target="_blank" rel="noopener noreferrer" class="font-mono hover:underline">{{ marker.ref }}</a>
          <span v-else-if="marker.ref" class="font-mono">{{ marker.ref }}</span>
          <span v-else class="text-(--ui-text-dimmed)">—</span>
        </MarkerFact>
        <MarkerFact label="Commit" :icon="GitCommitIcon" :gutter="gutter">
          <a v-if="commitLink && marker.commit" :href="commitLink" target="_blank" rel="noopener noreferrer" class="font-mono hover:underline" :title="marker.commit">{{ shortSha(marker.commit) }}</a>
          <span v-else-if="marker.commit" class="font-mono" :title="marker.commit">{{ shortSha(marker.commit) }}</span>
          <span v-else class="text-(--ui-text-dimmed)">—</span>
        </MarkerFact>
        <MarkerFact label="Release" :icon="PackageIcon" :gutter="gutter">
          <span v-if="marker.release" class="font-mono">{{ marker.release }}</span>
          <span v-else class="text-(--ui-text-dimmed)">—</span>
        </MarkerFact>
      </dl>
    </div>
    <p v-else class="border-b border-(--ui-border) py-4 text-sm text-(--ui-text-muted)" :class="gutter">
      No commit, ref, repository or release on this marker. Send <code class="font-mono text-xs">repository</code> and <code class="font-mono text-xs">commit</code> with it (the CLI does so in CI) to see what changed.
    </p>

    <section class="flex flex-col gap-3 py-4" :class="gutter" aria-label="Compared with the previous marker">
      <h3 class="flex items-center gap-1.5 text-xs font-medium text-(--ui-text-highlighted)"><Icon :icon="HistoryIcon" class="size-3.5 text-(--ui-text-dimmed)" />Compared with the previous marker for {{ scope }}</h3>
      <p v-if="error" class="flex items-center gap-2 text-sm text-(--ui-error)"><Icon :icon="AlertCircleIcon" class="size-4 shrink-0" />{{ error }}</p>
      <div v-else-if="previous === undefined" class="flex flex-col gap-2"><USkeleton class="h-4 w-2/3" /><USkeleton class="h-4 w-1/2" /><USkeleton class="h-4 w-1/3" /></div>
      <p v-else-if="previous === null" class="text-sm text-(--ui-text-muted)">No earlier marker for {{ scope }}.</p>
      <template v-else>
        <button type="button" class="flex min-w-0 items-center gap-2 text-left text-sm hover:underline" @click="emit('select', previous)">
          <MarkerType :type="previous.type" />
          <span class="truncate font-medium text-(--ui-text-highlighted)">{{ previous.name }}</span>
          <StatusText v-if="previousStatus" :meta="previousStatus" />
        </button>
        <dl class="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1.5 text-xs">
          <dt class="text-(--ui-text-muted)">Time since</dt>
          <dd class="font-mono tabular-nums">
            <Quantity :text="formatSpan(marker.startTime - previous.startTime)" /> <span class="text-(--ui-text-muted)">(<Timestamp :date="previous.startTime" format="absolute" />)</span>
          </dd>
          <template v-if="previous.release || marker.release">
            <dt class="text-(--ui-text-muted)">Release</dt>
            <dd class="font-mono">{{ previous.release ?? "—" }} <span class="text-(--ui-text-dimmed)">→</span> {{ marker.release ?? "—" }}</dd>
          </template>
          <template v-if="previous.commit || marker.commit">
            <dt class="text-(--ui-text-muted)">Commit</dt>
            <dd class="font-mono">
              <a v-if="previousCommitLink && previous.commit" :href="previousCommitLink" target="_blank" rel="noopener noreferrer" class="hover:underline">{{ shortSha(previous.commit) }}</a>
              <span v-else>{{ previous.commit ? shortSha(previous.commit) : "—" }}</span>
              <span class="text-(--ui-text-dimmed)"> → </span>
              <a v-if="commitLink && marker.commit" :href="commitLink" target="_blank" rel="noopener noreferrer" class="hover:underline">{{ shortSha(marker.commit) }}</a>
              <span v-else>{{ marker.commit ? shortSha(marker.commit) : "—" }}</span>
            </dd>
          </template>
          <template v-if="previous.ref && previous.ref !== marker.ref">
            <dt class="text-(--ui-text-muted)">Ref</dt>
            <dd class="font-mono">{{ previous.ref }} <span class="text-(--ui-text-dimmed)">→</span> {{ marker.ref ?? "—" }}</dd>
          </template>
        </dl>
        <div v-if="compare">
          <Button as="a" :href="compare" target="_blank" rel="noopener noreferrer" variant="secondary" size="sm"><Icon :icon="GitCompareIcon" />Compare changes</Button>
        </div>
        <p v-else-if="previous.commit !== marker.commit" class="text-xs text-(--ui-text-muted)">
          A compare link needs a commit on both markers and a GitHub or GitLab repository.
        </p>
      </template>
    </section>
  </div>
</template>
