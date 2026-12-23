<script setup lang="ts">
import MarkerType from "~/components/markers/MarkerType.vue";
import StatusText from "~/components/StatusText.vue";
import { Icon } from "~/components/ui/icon";
import { useAlertsApi } from "~/composables/api/alerts";
import { useIssuesApi } from "~/composables/api/issues";
import { useMarkersApi } from "~/composables/api/markers";
import { getApiError } from "~/utils/api-types";
import { type Incident, SEVERITY_META } from "~/utils/alerts-types";
import { AlertCircleIcon, BugIcon, PinIcon, SirenIcon } from "~/utils/icons";
import { formatCount, type Issue, issueStatusMeta, issueTitle } from "~/utils/issues-types";
import { formatSpan, inFollowUp, type Marker, offsetLabel, RELATED_WINDOW_MS } from "~/utils/markers-types";
const wp = useWorkspacePath();

// What followed the marker: issues first seen in its service soon after it, alert incidents that opened
// then, and the other markers within an hour of it. Each list loads on its own, so one slow API does not
// hold the others.
const props = defineProps<{ marker: Marker; gutter: string }>();
const emit = defineEmits<{ select: [marker: Marker] }>();

const issuesApi = useIssuesApi();
const alertsApi = useAlertsApi();
const markersApi = useMarkersApi();

const NEARBY_MS = 3_600_000;

type Loaded<T> = { rows: T[] | null; error: string | null };
const issues = reactive<Loaded<Issue>>({ rows: null, error: null });
const incidents = reactive<Loaded<Incident>>({ rows: null, error: null });
const nearby = reactive<Loaded<Marker>>({ rows: null, error: null });

let runId = 0;
async function fill<T>(target: Loaded<T>, id: number, load: () => Promise<T[]>, message: string) {
  target.rows = null;
  target.error = null;
  try {
    const rows = await load();
    if (id === runId) target.rows = rows;
  } catch (cause) {
    if (id === runId) target.error = getApiError(message, cause).message;
  }
}

watch(
  () => [props.marker.id, props.marker.startTime, props.marker.endTime, props.marker.service],
  () => {
    const id = ++runId;
    const marker = props.marker;
    // The issues API has no time filter: the 100 most recently seen issues of the service are checked for
    // a first sighting in the follow-up window, which covers recent markers, the ones people look at.
    void fill(
      issues,
      id,
      async () =>
        (await issuesApi.list({ service: marker.service ?? undefined, limit: 100 })).issues
          .filter((issue) => inFollowUp(marker, issue.firstSeenAt))
          .sort((a, b) => a.firstSeenAt - b.firstSeenAt),
      "The issues did not load.",
    );
    void fill(
      incidents,
      id,
      async () => (await alertsApi.incidents.list({ limit: 500 })).filter((incident) => inFollowUp(marker, incident.openedAt)).sort((a, b) => a.openedAt - b.openedAt),
      "The incidents did not load.",
    );
    void fill(
      nearby,
      id,
      async () =>
        (await markersApi.list({ from: marker.startTime - NEARBY_MS, to: marker.startTime + NEARBY_MS, limit: 100 }))
          .filter((other) => other.id !== marker.id)
          .sort((a, b) => a.startTime - b.startTime),
      "The nearby markers did not load.",
    );
  },
  { immediate: true },
);

const followUp = formatSpan(RELATED_WINDOW_MS);
const ROW = "flex min-w-0 items-center gap-3 py-2 hover:bg-(--ui-bg-hover)";
const OFFSET = "w-14 shrink-0 text-right font-mono text-xs tabular-nums text-(--ui-text-muted)";
</script>

<template>
  <div class="flex flex-col divide-y divide-(--ui-border)">
    <section aria-label="New issues">
      <h3 class="flex items-center gap-1.5 border-b border-(--ui-border) py-2.5 text-xs font-medium text-(--ui-text-highlighted)" :class="gutter">
        <Icon :icon="BugIcon" class="size-3.5 text-(--ui-text-dimmed)" />New issues{{ marker.service ? ` in ${marker.service}` : "" }}
        <span class="font-normal text-(--ui-text-muted)">· first seen within {{ followUp }}</span>
        <span v-if="issues.rows" class="ml-auto font-mono font-normal tabular-nums text-(--ui-text-muted)">{{ issues.rows.length }}</span>
      </h3>
      <p v-if="issues.error" class="flex items-center gap-2 py-3 text-sm text-(--ui-error)" :class="gutter"><Icon :icon="AlertCircleIcon" class="size-4 shrink-0" />{{ issues.error }}</p>
      <div v-else-if="!issues.rows" class="flex flex-col gap-2.5 py-3" :class="gutter"><USkeleton v-for="n in 3" :key="n" class="h-4 w-full" /></div>
      <p v-else-if="issues.rows.length === 0" class="py-4 text-sm text-(--ui-text-muted)" :class="gutter">No new issues after it.</p>
      <ul v-else class="divide-y divide-(--ui-border)">
        <li v-for="issue in issues.rows" :key="issue.id">
          <NuxtLink :to="wp(`/issues/${encodeURIComponent(issue.id)}`)" :class="[ROW, gutter]">
            <span :class="OFFSET">{{ offsetLabel(issue.firstSeenAt - marker.startTime) }}</span>
            <span class="min-w-0 flex-1 truncate text-sm text-(--ui-text-highlighted)">{{ issueTitle(issue) }}</span>
            <StatusText :meta="issueStatusMeta(issue)" />
            <span class="shrink-0 font-mono text-xs tabular-nums text-(--ui-text-muted)">{{ formatCount(issue.count) }}×</span>
          </NuxtLink>
        </li>
      </ul>
    </section>

    <section aria-label="Incidents">
      <h3 class="flex items-center gap-1.5 border-b border-(--ui-border) py-2.5 text-xs font-medium text-(--ui-text-highlighted)" :class="gutter">
        <Icon :icon="SirenIcon" class="size-3.5 text-(--ui-text-dimmed)" />Incidents
        <span class="font-normal text-(--ui-text-muted)">· opened within {{ followUp }}</span>
        <span v-if="incidents.rows" class="ml-auto font-mono font-normal tabular-nums text-(--ui-text-muted)">{{ incidents.rows.length }}</span>
      </h3>
      <p v-if="incidents.error" class="flex items-center gap-2 py-3 text-sm text-(--ui-error)" :class="gutter"><Icon :icon="AlertCircleIcon" class="size-4 shrink-0" />{{ incidents.error }}</p>
      <div v-else-if="!incidents.rows" class="flex flex-col gap-2.5 py-3" :class="gutter"><USkeleton v-for="n in 2" :key="n" class="h-4 w-full" /></div>
      <p v-else-if="incidents.rows.length === 0" class="py-4 text-sm text-(--ui-text-muted)" :class="gutter">No incidents opened after it.</p>
      <ul v-else class="divide-y divide-(--ui-border)">
        <li v-for="incident in incidents.rows" :key="incident.id">
          <NuxtLink :to="wp(`/alerts/incidents/${encodeURIComponent(incident.id)}`)" :class="[ROW, gutter]">
            <span :class="OFFSET">{{ offsetLabel(incident.openedAt - marker.startTime) }}</span>
            <span class="min-w-0 flex-1 truncate text-sm text-(--ui-text-highlighted)">
              {{ incident.title }}<span v-if="incident.groupLabel" class="text-(--ui-text-muted)"> · {{ incident.groupLabel }}</span>
            </span>
            <StatusText :meta="SEVERITY_META[incident.severity]" />
            <span class="shrink-0 text-xs text-(--ui-text-muted)">{{ incident.resolvedAt ? "Resolved" : "Open" }}</span>
          </NuxtLink>
        </li>
      </ul>
    </section>

    <section aria-label="Nearby markers">
      <h3 class="flex items-center gap-1.5 border-b border-(--ui-border) py-2.5 text-xs font-medium text-(--ui-text-highlighted)" :class="gutter">
        <Icon :icon="PinIcon" class="size-3.5 text-(--ui-text-dimmed)" />Nearby markers
        <span class="font-normal text-(--ui-text-muted)">· within an hour</span>
        <span v-if="nearby.rows" class="ml-auto font-mono font-normal tabular-nums text-(--ui-text-muted)">{{ nearby.rows.length }}</span>
      </h3>
      <p v-if="nearby.error" class="flex items-center gap-2 py-3 text-sm text-(--ui-error)" :class="gutter"><Icon :icon="AlertCircleIcon" class="size-4 shrink-0" />{{ nearby.error }}</p>
      <div v-else-if="!nearby.rows" class="flex flex-col gap-2.5 py-3" :class="gutter"><USkeleton v-for="n in 2" :key="n" class="h-4 w-full" /></div>
      <p v-else-if="nearby.rows.length === 0" class="py-4 text-sm text-(--ui-text-muted)" :class="gutter">No other markers within an hour.</p>
      <ul v-else class="divide-y divide-(--ui-border)">
        <li v-for="other in nearby.rows" :key="other.id">
          <button type="button" class="w-full text-left" :class="[ROW, gutter]" @click="emit('select', other)">
            <span :class="OFFSET">{{ offsetLabel(other.startTime - marker.startTime) }}</span>
            <span class="min-w-0 flex-1 truncate text-sm text-(--ui-text-highlighted)">{{ other.name }}</span>
            <span v-if="other.service" class="shrink-0 font-mono text-xs text-(--ui-text-muted)">{{ other.service }}</span>
            <MarkerType :type="other.type" />
          </button>
        </li>
      </ul>
    </section>
  </div>
</template>
