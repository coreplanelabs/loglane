<script setup lang="ts">
import { Button } from "~/components/ui/button";
import { Icon } from "~/components/ui/icon";
import StatusText from "~/components/StatusText.vue";
import TimeframePicker from "~/components/telemetry/TimeframePicker.vue";
import IssueOccurrences from "~/components/issues/IssueOccurrences.vue";
import IssueStackTrace from "~/components/issues/IssueStackTrace.vue";
import { useIssuesApi } from "~/composables/api/issues";
import { useBreadcrumbLabel } from "~/composables/useBreadcrumbs";
import { useSettings } from "~/composables/useSettings";
import { useTracePanel } from "~/composables/useTracePanel";
import { getApiError } from "~/utils/api-types";
import { formatCount, type Issue, issueOccurrencesQuery, type IssueStatus, issueStatusMeta, issueTitle } from "~/utils/issues-types";
import {
  CalendarPlusIcon,
  ChartLineIcon,
  EllipsisIcon,
  EyeOffIcon,
  CircleIcon,
  Clock01Icon,
  Layers01Icon,
  RefreshIcon,
  RotateCcwIcon,
  SearchIcon,
  ServerIcon,
  TextAlignLeftIcon,
} from "~/utils/icons";
import { encodeExplorerQuery, type TimeRange } from "~/utils/telemetry/query";
import { traceRefPath } from "~/utils/trace-panel";
const wp = useWorkspacePath();

definePageMeta({ layout: "app", middleware: ["auth"] });

const api = useIssuesApi();
const route = useRoute();
const toast = useToast();
const { settings, load: loadSettings } = useSettings();

const id = computed(() => String(route.params.id));
const issue = ref<Issue | null>(null);
const failed = ref<{ message: string; status?: number } | null>(null);

useSeoMeta({ title: () => (issue.value ? `${issue.value.exceptionType} · Issues · Loglane` : "Issue · Loglane") });
// The crumb names the issue as its heading does, cut short so a long message does not push the bar's actions off.
const CRUMB_MAX = 72;
useBreadcrumbLabel(() => {
  if (!issue.value) return null;
  const title = issueTitle(issue.value);
  return title.length > CRUMB_MAX ? `${title.slice(0, CRUMB_MAX - 1).trimEnd()}…` : title;
});

async function load() {
  try {
    issue.value = await api.get(id.value);
    failed.value = null;
  } catch (error) {
    const { message, status } = getApiError("Loglane could not load the issue.", error);
    failed.value = { message, status };
  }
}
onMounted(() => {
  void load();
  void loadSettings();
});

// The range of the occurrences, in the URL; a day by default, so a quiet issue still shows events.
const DEFAULT_ISSUE_RANGE: TimeRange = { kind: "relative", ms: 86_400_000 };
// The range follows the user between pages; see usePageTimeRange.
const { range, applyRange: applyPageRange } = usePageTimeRange({ fallback: DEFAULT_ISSUE_RANGE, maxDays: () => settings.value?.maxQueryDays });
const now = ref(Date.now());
function applyRange(next: TimeRange) {
  now.value = Date.now();
  applyPageRange(next);
}
// A span dragged on one of the page's charts becomes its range.
provideChartZoom((from, to) => applyRange({ kind: "absolute", from, to }));
async function refresh() {
  now.value = Date.now();
  await load();
}

const busy = ref<IssueStatus | null>(null);
async function setStatus(status: IssueStatus) {
  if (!issue.value) return;
  busy.value = status;
  try {
    issue.value = await api.setStatus(issue.value.id, { version: issue.value.version, status });
    toast.add({ title: status === "resolved" ? "Issue resolved" : status === "ignored" ? "Issue ignored" : "Issue reopened" });
  } catch (error) {
    const { message, status: code } = getApiError("Loglane could not change the issue.", error);
    toast.add({ title: message, color: "error", actions: code === 409 ? [{ label: "Reload", onClick: () => void load() }] : undefined });
  } finally {
    busy.value = null;
  }
}

const exploreLink = computed(() => wp({ path: "/explore", query: { q: encodeExplorerQuery(issueOccurrencesQuery(id.value, range.value, "events")) } }));
// The header keeps the one status change you most likely want (Resolve, or Reopen); the rest is in its menu.
const menu = computed(() => [
  [{ label: "Open in Explorer", icon: ChartLineIcon, onSelect: (): void => void navigateTo(exploreLink.value) }],
  ...(issue.value?.status === "open" ? [[{ label: "Ignore", icon: EyeOffIcon, disabled: !!busy.value, onSelect: (): void => void setStatus("ignored") }]] : []),
]);
// The latest trace opens in the app's trace panel; cmd or ctrl click opens its page in a new tab.
const { onTraceLinkClick } = useTracePanel();
const lastTrace = computed(() => (issue.value?.lastTraceId ? { traceId: issue.value.lastTraceId, at: issue.value.lastSeenAt } : null));
</script>

<template>
  <div class="flex min-h-0 flex-1 flex-col overflow-y-auto">
    <div v-if="failed && !issue" class="flex flex-1 items-center justify-center px-6 pb-24">
      <div class="w-full max-w-md space-y-3">
        <Icon :icon="SearchIcon" class="size-10 text-(--ui-text-dimmed)" />
        <h1 class="text-[26px] leading-tight font-medium tracking-tight">{{ failed.status === 404 ? "Loglane cannot find this issue" : "The issue did not load" }}</h1>
        <p class="text-sm text-(--ui-text-muted)">{{ failed.status === 404 ? "Its first occurrence may still be on its way. Try again in a minute." : failed.message }}</p>
        <Button variant="secondary" size="sm" @click="load">Try again</Button>
      </div>
    </div>

    <template v-else>
      <div v-if="!issue" class="flex flex-col gap-2 border-b border-(--ui-border) px-3 pt-5 pb-4 sm:px-6">
        <USkeleton class="h-6 w-96 max-w-full" />
        <USkeleton class="h-4 w-64 max-w-full" />
      </div>
      <PageHeader v-else :title="issueTitle(issue)" :description="issue.culprit ?? undefined" bordered>
        <template #actions>
          <TimeframePicker :range="range" :max-days="settings?.maxQueryDays" @apply="applyRange" />
          <UTooltip text="Refresh">
            <Button variant="ghost" size="icon-sm" aria-label="Refresh" @click="refresh"><Icon :icon="RefreshIcon" /></Button>
          </UTooltip>
          <Button v-if="issue.status === 'open'" size="sm" :loading="busy === 'resolved'" :disabled="!!busy" @click="setStatus('resolved')">Resolve</Button>
          <Button v-else size="sm" :loading="busy === 'open'" :disabled="!!busy" @click="setStatus('open')">Reopen</Button>
          <UDropdownMenu :items="menu" :content="{ align: 'end', side: 'bottom', sideOffset: 8 }">
            <Button variant="ghost" size="icon-sm" aria-label="Issue actions" :loading="busy === 'ignored'"><Icon :icon="EllipsisIcon" /></Button>
          </UDropdownMenu>
        </template>
      </PageHeader>

      <template v-if="!issue">
        <PanelGrid :cols="6">
          <div v-for="n in 6" :key="n" class="flex flex-col gap-2 px-3 py-3 sm:px-6"><USkeleton class="h-3 w-16" /><USkeleton class="h-5 w-20" /></div>
        </PanelGrid>
        <div class="flex flex-col gap-3 px-3 py-4 sm:px-6"><USkeleton class="h-4 w-24" /><USkeleton class="h-56 w-full" /></div>
      </template>

      <template v-else>
        <PanelGrid :cols="6">
          <div class="flex min-w-0 flex-col gap-1 px-3 py-3 sm:px-6">
            <MetaItem :icon="CircleIcon" class="text-xs text-(--ui-text-muted)">Status</MetaItem>
            <StatusText :meta="issueStatusMeta(issue)" size="sm" />
          </div>
          <div class="flex min-w-0 flex-col gap-1 px-3 py-3 sm:px-6">
            <MetaItem :icon="Layers01Icon" class="text-xs text-(--ui-text-muted)">Events</MetaItem>
            <span class="font-mono text-sm tabular-nums text-(--ui-text-highlighted)" :title="issue.count.toLocaleString('en')">{{ formatCount(issue.count) }}</span>
          </div>
          <div class="flex min-w-0 flex-col gap-1 px-3 py-3 sm:px-6">
            <MetaItem :icon="ServerIcon" class="text-xs text-(--ui-text-muted)">Service</MetaItem>
            <NuxtLink v-if="issue.service" :to="wp(`/services/${encodeURIComponent(issue.service)}`)" class="truncate text-sm text-(--ui-text-highlighted) hover:underline">{{ issue.service }}</NuxtLink>
            <span v-else class="text-sm text-(--ui-text-dimmed)">–</span>
          </div>
          <div class="flex min-w-0 flex-col gap-1 px-3 py-3 sm:px-6">
            <MetaItem :icon="Clock01Icon" class="text-xs text-(--ui-text-muted)">Last seen</MetaItem>
            <span class="text-sm"><Timestamp :date="issue.lastSeenAt" format="relative" action="Last seen" /></span>
          </div>
          <div class="flex min-w-0 flex-col gap-1 px-3 py-3 sm:px-6">
            <MetaItem :icon="CalendarPlusIcon" class="text-xs text-(--ui-text-muted)">First seen</MetaItem>
            <span class="text-sm"><Timestamp :date="issue.firstSeenAt" format="relative" action="First seen" /></span>
          </div>
          <div class="flex min-w-0 flex-col gap-1 px-3 py-3 sm:px-6">
            <MetaItem :icon="TextAlignLeftIcon" class="text-xs text-(--ui-text-muted)">Latest trace</MetaItem>
            <a v-if="lastTrace" :href="wp(traceRefPath(lastTrace))" class="inline-flex items-center gap-1 text-sm hover:text-(--ui-text-highlighted)" @click="onTraceLinkClick($event, lastTrace)">View trace</a>
            <span v-else class="text-sm text-(--ui-text-dimmed)">–</span>
          </div>
        </PanelGrid>
        <p v-if="issue.regressionCount > 0" class="flex items-center gap-2 border-b border-(--ui-border) bg-(--ui-warning)/5 px-3 py-2 text-xs text-(--ui-text-muted) sm:px-6">
          <Icon :icon="RotateCcwIcon" class="size-3.5 text-(--ui-warning)" />
          Came back {{ issue.regressionCount === 1 ? "once" : `${issue.regressionCount} times` }} after being resolved, most recently
          <Timestamp :date="issue.regressedAt" format="relative" action="Came back" />.
        </p>

        <PanelStack>
          <IssueStackTrace :stacktrace="issue.stacktrace" />
          <IssueOccurrences :issue-id="issue.id" :issue-title="issueTitle(issue)" :range="range" :now="now" />
        </PanelStack>
      </template>
    </template>
  </div>
</template>
