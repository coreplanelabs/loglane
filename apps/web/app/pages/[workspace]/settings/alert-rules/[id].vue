<script setup lang="ts">
import type { TableColumn, TableRow } from "@nuxt/ui";
import ConfirmModal from "~/components/alerts/ConfirmModal.vue";
import RuleConditionForm from "~/components/alerts/RuleConditionForm.vue";
import RuleDetailsForm from "~/components/alerts/RuleDetailsForm.vue";
import RulePreview from "~/components/alerts/RulePreview.vue";
import IncidentSlideover from "~/components/alerts/IncidentSlideover.vue";
import StatusText from "~/components/StatusText.vue";
import Timestamp from "~/components/Timestamp.vue";
import TelemetryExplorer from "~/components/telemetry/TelemetryExplorer.vue";
import { Button } from "~/components/ui/button";
import { Icon } from "~/components/ui/icon";
import { Tabs, TabsList, TabsTrigger } from "~/components/ui/tabs";
import { useAlertsApi } from "~/composables/api/alerts";
import { useBreadcrumbLabel } from "~/composables/useBreadcrumbs";
import { useSettings } from "~/composables/useSettings";
import {
  ALERT_COMPARATORS,
  type AlertPreview,
  type AlertRule,
  COMPARATOR_LABELS,
  COMPARATOR_SYMBOLS,
  type Destination,
  defaultRuleDraft,
  formatValue,
  type Incident,
  incidentStatusMeta,
  NO_DATA_LABELS,
  NO_DATA_MODES,
  RULE_STATUS_META,
  type RuleDraft,
  ruleProblem,
} from "~/utils/alerts-types";
import { getApiError } from "~/utils/api-types";
import { BellIcon, ChartLineIcon, EllipsisIcon, HistoryIcon, SettingsIcon, SirenIcon, TrashIcon, ZapIcon } from "~/utils/icons";
import { LIST_TABLE_UI, rowLinkOptions, wantsNewTab } from "~/utils/table-rows";
import { type SortingState, sortHeader } from "~/utils/table-sort";
import { calculationLabel, canShowOnDashboard, decodeExplorerQuery, defaultExplorerQuery, type ExplorerQuery } from "~/utils/telemetry/query";
const wp = useWorkspacePath();

definePageMeta({ layout: "app", middleware: ["auth"] });

const api = useAlertsApi();
const route = useRoute();
const toast = useToast();
const { settings, load: loadSettings } = useSettings();

const isNew = computed(() => route.params.id === "new");
// New rules are made in the steps of the new-rule modal, on the rules list; an old /new link opens it there.
if (isNew.value) void navigateTo(wp({ path: "/settings/alert-rules", query: { new: "1", ...(route.query.q ? { q: route.query.q } : {}) } }), { replace: true });
const rule = ref<AlertRule | null>(null);
const failed = ref<string | null>(null);
const copy = (query: ExplorerQuery): ExplorerQuery => JSON.parse(JSON.stringify(query));

// A new rule can start from an explorer query passed as ?q=<encoded query>.
const startQuery = (): ExplorerQuery => {
  const query = route.query.q ? decodeExplorerQuery(route.query.q) : defaultExplorerQuery();
  return { ...query, view: "calculations", calculations: query.calculations.length ? query.calculations : [{ operator: "count" }] };
};

const draft = ref<RuleDraft>(defaultRuleDraft(startQuery()));
const query = ref<ExplorerQuery>(copy(draft.value.query));
const explorer = ref<{ draft: ExplorerQuery } | null>(null);
const session = ref(0);
const destinations = ref<Destination[] | null>(null);
const incidents = ref<Incident[]>([]);

useSeoMeta({ title: () => `${isNew.value ? "New rule" : (rule.value?.name ?? "Rule")} · Alert rules · Loglane` });
// Alerts › Rules › <name>; a new rule keeps the route's "New rule".
useBreadcrumbLabel(() => (isNew.value ? null : rule.value?.name));

function fromRule(value: AlertRule) {
  rule.value = value;
  const base = defaultRuleDraft(copy(value.query));
  const next = { ...base };
  for (const key of Object.keys(base) as Array<keyof RuleDraft>) (next as Record<string, unknown>)[key] = value[key];
  draft.value = { ...next, query: copy(value.query), destinationIds: [...value.destinationIds] };
  query.value = copy(value.query);
  session.value += 1;
}

onMounted(async () => {
  void loadSettings();
  api.destinations
    .list()
    .then((result) => {
      destinations.value = result.destinations;
    })
    .catch(() => {
      destinations.value = [];
    });
  if (isNew.value) return;
  try {
    fromRule(await api.rules.get(String(route.params.id)));
    incidents.value = await api.incidents.list({ sourceId: String(route.params.id), limit: 20 });
  } catch (error) {
    failed.value = getApiError("Loglane could not load the rule.", error).message;
  }
});

// What the explorer holds now, run or not.
const currentQuery = computed(() => explorer.value?.draft ?? query.value);
const queryComplete = computed(() => canShowOnDashboard(currentQuery.value));
const firstCalculation = computed(() => (currentQuery.value.calculations[0] ? calculationLabel(currentQuery.value.calculations[0]) : "value"));
const problem = computed(() => ruleProblem({ ...draft.value, query: currentQuery.value }, queryComplete.value));

// The editor's tabs, in the URL as ?tab=. History is a saved rule's last check and incidents.
const router = useRouter();
const TABS = ["details", "query", "condition", "preview", "history"] as const;
type Tab = (typeof TABS)[number];
const TAB_META: Record<Tab, { label: string; icon: string }> = {
  details: { label: "Details", icon: SettingsIcon },
  query: { label: "Query", icon: ChartLineIcon },
  condition: { label: "Condition", icon: ZapIcon },
  preview: { label: "Preview", icon: BellIcon },
  history: { label: "History", icon: HistoryIcon },
};
const shownTabs = computed(() => TABS.filter((id) => id !== "history" || !isNew.value));
const tab = computed<Tab>({
  get: () => shownTabs.value.find((id) => id === route.query.tab) ?? "details",
  set: (value) => void router.replace({ query: { ...route.query, tab: value === "details" ? undefined : value } }),
});
// Which tab holds what a problem is about, so the warning can take you there.
const problemTab = computed<Tab | null>(() => {
  if (!problem.value) return null;
  if (!draft.value.name.trim()) return "details";
  if (!queryComplete.value) return "query";
  return "condition";
});
// The tables of the page: one row per group, framed by their panel's lines.
const PANEL_TABLE_UI = { ...LIST_TABLE_UI, root: "relative overflow-auto" };
type GroupState = AlertRule["groups"][number];
const groupCell = (label: string | null) => h("span", { class: "font-mono text-xs" }, label ?? "All events");
const valueCell = (value: number | null) => h("span", { class: "font-mono tabular-nums" }, formatValue(value));
const RESULT_CLASS = { breached: "text-(--ui-error)", healthy: "text-(--ui-success)", skipped: "text-(--ui-text-muted)" } as const;
// Sorting by result puts breaching groups first (highest first), then OK, then no data.
const RESULT_RANK = { breached: 2, healthy: 1, skipped: 0 } as const;
const groupSorting = ref<SortingState>([]);
const incidentSorting = ref<SortingState>([]);
const groupColumns: TableColumn<GroupState>[] = [
  { id: "group", header: sortHeader("Group"), accessorFn: (row) => row.groupLabel ?? "All events", cell: ({ row }) => groupCell(row.original.groupLabel) },
  {
    id: "value",
    header: sortHeader("Value", "right"),
    accessorFn: (row) => (row.lastValue !== null && Number.isFinite(row.lastValue) ? row.lastValue : undefined),
    sortUndefined: "last",
    meta: { class: { th: "text-right", td: "text-right" } },
    cell: ({ row }) => valueCell(row.original.lastValue),
  },
  {
    id: "result",
    header: sortHeader("Result"),
    accessorFn: (row) => RESULT_RANK[row.lastStatus ?? "skipped"],
    cell: ({ row }) => {
      const status = row.original.lastStatus;
      return h("span", { class: ["text-xs", RESULT_CLASS[status ?? "skipped"]] }, status === "breached" ? "Breaching" : status === "healthy" ? "OK" : "No data");
    },
  },
  {
    id: "streak",
    header: sortHeader("In a row"),
    // Breaching streaks count up from zero; healthy streaks count down, so the longest breach sorts highest.
    accessorFn: (row) => (row.lastStatus === "breached" ? row.consecutiveBreaches : -row.consecutiveHealthy),
    cell: ({ row }) =>
      h(
        "span",
        { class: "font-mono text-xs tabular-nums text-(--ui-text-muted)" },
        row.original.lastStatus === "breached" ? `${row.original.consecutiveBreaches} breaching` : `${row.original.consecutiveHealthy} healthy`,
      ),
  },
];
const incidentColumns: TableColumn<Incident>[] = [
  {
    id: "status",
    header: sortHeader("Status"),
    // Open first (highest first), then acknowledged, then resolved.
    accessorFn: (row) => (row.status === "resolved" ? 0 : row.acknowledgedAt ? 1 : 2),
    cell: ({ row }) =>
      h(
        "a",
        {
          href: wp(`/alerts/incidents/${row.original.id}`),
          class: "inline-flex",
          onClick: (event: MouseEvent) => {
            event.stopPropagation();
            if (wantsNewTab(event)) return;
            event.preventDefault();
            openIncidentId.value = row.original.id;
          },
        },
        [h(StatusText, { meta: incidentStatusMeta(row.original) })],
      ),
  },
  {
    id: "group",
    header: sortHeader("Group"),
    accessorFn: (row) => row.groupLabel ?? "All events",
    cell: ({ row }) => h("span", { class: "font-mono text-xs text-(--ui-text-muted)" }, row.original.groupLabel ?? "All events"),
  },
  {
    id: "opened",
    header: sortHeader("Opened"),
    accessorFn: (row) => row.openedAt,
    cell: ({ row }) => h("span", { class: "text-(--ui-text-muted)" }, h(Timestamp, { date: row.original.openedAt, format: "relative", action: "Opened" })),
  },
  {
    id: "resolved",
    header: sortHeader("Resolved"),
    accessorFn: (row) => row.resolvedAt ?? undefined,
    sortUndefined: "last",
    cell: ({ row }) =>
      row.original.resolvedAt
        ? h("span", { class: "text-(--ui-text-muted)" }, h(Timestamp, { date: row.original.resolvedAt, format: "relative", action: "Resolved" }))
        : h("span", { class: "text-(--ui-text-dimmed)" }, "-"),
  },
];
// A recent incident opens in the incident panel, over the rule; cmd, ctrl or shift click opens its page in a new tab.
const openIncidentId = ref<string | null>(null);
function openIncident(event: Event, row: TableRow<Incident>) {
  const newTab = rowLinkOptions(event);
  if (newTab) void navigateTo(wp(`/alerts/incidents/${row.original.id}`), newTab);
  else openIncidentId.value = row.original.id;
}
function incidentChanged(next: Incident) {
  incidents.value = incidents.value.map((incident) => (incident.id === next.id ? next : incident));
}

// ---------- save and delete ----------

const saving = ref(false);
async function save() {
  if (problem.value) return;
  saving.value = true;
  const body: RuleDraft = { ...draft.value, name: draft.value.name.trim(), query: copy(currentQuery.value) };
  try {
    if (isNew.value) {
      const created = await api.rules.create(body);
      toast.add({ title: "Rule created", description: "It is checked every minute from now on." });
      await navigateTo(wp(`/settings/alert-rules/${created.id}`), { replace: true });
      fromRule(created);
    } else if (rule.value) {
      fromRule(await api.rules.update(rule.value.id, { ...body, version: rule.value.version }));
      toast.add({ title: "Rule saved" });
    }
  } catch (error) {
    toast.add({ title: getApiError("Loglane could not save the rule.", error).message, color: "error" });
  } finally {
    saving.value = false;
  }
}

const deleteOpen = ref(false);
const menu = computed(() => [
  [
    {
      label: "Delete…",
      icon: TrashIcon,
      color: "error" as const,
      onSelect: () => {
        deleteOpen.value = true;
      },
    },
  ],
]);

const deleting = ref(false);
async function remove() {
  if (!rule.value) return;
  deleting.value = true;
  try {
    await api.rules.remove(rule.value.id);
    toast.add({ title: "Rule deleted" });
    await navigateTo(wp("/settings/alert-rules"));
  } catch (error) {
    toast.add({ title: getApiError("Loglane could not delete the rule.", error).message, color: "error" });
  } finally {
    deleting.value = false;
    deleteOpen.value = false;
  }
}
</script>

<template>
  <div class="flex min-h-0 flex-1 flex-col overflow-y-auto">
    <p v-if="failed" class="border-y border-(--ui-border) bg-(--ui-error)/5 px-3 py-3 text-sm text-(--ui-error) sm:px-6">{{ failed }}</p>
    <template v-else-if="isNew || rule">
      <PageHeader :title="isNew ? 'New alert rule' : (rule?.name ?? '')" description="Opens an incident when a calculation crosses its threshold.">
        <template v-if="rule" #meta>
          <StatusText :meta="RULE_STATUS_META[rule.status]" />
          <MetaItem :icon="HistoryIcon">
            <template v-if="rule.lastEvaluatedAt">Last checked <Timestamp :date="rule.lastEvaluatedAt" format="relative" action="Last checked" /></template>
            <template v-else>Not checked yet</template>
          </MetaItem>
          <span v-if="rule.lastError" class="text-(--ui-error)">{{ rule.lastError }}</span>
        </template>
        <template #actions>
          <Button size="sm" :loading="saving" :disabled="!!problem" @click="save">{{ isNew ? "Create rule" : "Save" }}</Button>
          <UDropdownMenu v-if="rule" :items="menu" :content="{ align: 'end', side: 'bottom', sideOffset: 8 }">
            <Button variant="ghost" size="icon-sm" aria-label="Rule actions"><Icon :icon="EllipsisIcon" /></Button>
          </UDropdownMenu>
        </template>
        <template #below>
          <Tabs v-model="tab">
            <TabsList>
              <TabsTrigger v-for="id in shownTabs" :key="id" :value="id">
                <Icon :icon="TAB_META[id].icon" />{{ TAB_META[id].label }}
                <span v-if="problemTab === id" class="size-1.5 rounded-full bg-(--ui-warning)" aria-label="Needs attention" />
                <span v-if="id === 'history' && incidents.length" class="font-mono text-xs tabular-nums text-(--ui-text-muted)">{{ incidents.length }}</span>
              </TabsTrigger>
            </TabsList>
          </Tabs>
        </template>
      </PageHeader>

      <div v-if="problem" class="flex shrink-0 items-center gap-2 border-b border-(--ui-border) bg-(--ui-warning)/5 px-3 py-2 text-sm text-(--ui-text) sm:px-6">
        <span class="min-w-0 flex-1">{{ problem }}</span>
        <Button v-if="problemTab && problemTab !== tab" variant="ghost" size="xs" class="shrink-0 text-(--ui-text-muted)" @click="tab = problemTab">Go to {{ TAB_META[problemTab].label }}</Button>
      </div>

      <div v-if="tab === 'details'"><RuleDetailsForm v-model="draft" :destinations="destinations" /></div>

      <!-- Query: kept mounted so the explorer's draft survives switching tabs. -->
      <div v-show="tab === 'query'" class="flex min-h-[32rem] flex-1 flex-col">
        <p class="shrink-0 border-b border-(--ui-border) px-3 py-2.5 text-sm text-(--ui-text-muted) sm:px-6">
          The first calculation is the one alerted on. A group-by checks each group on its own (up to 50). The time range here is only for looking; the rule uses its window.
        </p>
        <div class="flex min-h-0 flex-1 flex-col overflow-hidden">
          <TelemetryExplorer :key="session" ref="explorer" v-model:query="query" standalone :views="['calculations']" :max-days="settings?.maxQueryDays" />
        </div>
      </div>

      <div v-if="tab === 'condition'"><RuleConditionForm v-model="draft" :calculation="firstCalculation" /></div>
      <div v-if="tab === 'preview'"><RulePreview :draft="draft" :query="currentQuery" /></div>

      <!-- History: the last check per group and the incidents the rule opened. -->
      <PanelStack v-if="tab === 'history' && rule">
        <Panel title="Last check" :icon="HistoryIcon" flush>
          <UTable v-if="rule.groups.length" :data="rule.groups" v-model:sorting="groupSorting" :columns="groupColumns" :get-row-id="(group: GroupState) => group.groupKey" :ui="PANEL_TABLE_UI" />
          <p v-else class="px-3 py-3 text-sm text-(--ui-text-muted) sm:px-6">Not checked yet.</p>
        </Panel>
        <Panel title="Recent incidents" :icon="SirenIcon" flush>
          <UTable v-if="incidents.length" :data="incidents" v-model:sorting="incidentSorting" :columns="incidentColumns" :get-row-id="(incident: Incident) => incident.id" :ui="PANEL_TABLE_UI" @select="openIncident" />
          <p v-else class="px-3 py-3 text-sm text-(--ui-text-muted) sm:px-6">No incidents yet.</p>
        </Panel>
      </PanelStack>
      <IncidentSlideover v-model:id="openIncidentId" :list="incidents" @changed="incidentChanged" />
    </template>
    <div v-else class="flex flex-col">
      <div class="flex flex-col gap-2 border-b border-(--ui-border) px-3 pt-5 pb-4 sm:px-6">
        <USkeleton class="h-6 w-72" />
        <USkeleton class="h-4 w-96 max-w-full" />
      </div>
      <div v-for="n in 3" :key="n" class="flex flex-col gap-3 border-b border-(--ui-border) px-3 py-4 sm:px-6">
        <USkeleton class="h-4 w-32" />
        <USkeleton class="h-24 w-full" />
      </div>
    </div>

    <ConfirmModal
      v-model:open="deleteOpen"
      title="Delete this rule?"
      description="It stops being checked and its open incidents are resolved. Past incidents are kept."
      confirm-label="Delete rule"
      :busy="deleting"
      @confirm="remove"
    />
  </div>
</template>
