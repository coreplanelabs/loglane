<script setup lang="ts">
import { alertScheduleProblem } from "@loglane/core/alert-schedule";
import RuleConditionForm from "~/components/alerts/RuleConditionForm.vue";
import RuleDetailsForm from "~/components/alerts/RuleDetailsForm.vue";
import RulePreview from "~/components/alerts/RulePreview.vue";
import TelemetryExplorer from "~/components/telemetry/TelemetryExplorer.vue";
import { Button } from "~/components/ui/button";
import { Icon } from "~/components/ui/icon";
import { useAlertsApi } from "~/composables/api/alerts";
import { useSettings } from "~/composables/useSettings";
import { getApiError } from "~/utils/api-types";
import { type Destination, defaultRuleDraft, type RuleDraft } from "~/utils/alerts-types";
import { ArrowLeftIcon, CheckIcon } from "~/utils/icons";
import { calculationLabel, canShowOnDashboard, defaultExplorerQuery, type ExplorerQuery } from "~/utils/telemetry/query";
const wp = useWorkspacePath();

// A new alert rule, one step at a time: what to measure, when it breaches, what it is called and who hears
// about it, then one check run now before it is created. Earlier steps stay one click away in the
// indicator; later ones open once the steps before them are complete.
const open = defineModel<boolean>("open", { required: true });
const props = defineProps<{ initialQuery?: ExplorerQuery | null }>();

const api = useAlertsApi();
const toast = useToast();
const { settings, load: loadSettings } = useSettings();

const STEPS = [
  { id: "query", label: "Query", hint: "What to measure" },
  { id: "condition", label: "Condition", hint: "When it breaches" },
  { id: "details", label: "Details", hint: "Name and notifications" },
  { id: "preview", label: "Preview", hint: "Check it now" },
] as const;
type Step = (typeof STEPS)[number]["id"];

const startQuery = (): ExplorerQuery => {
  const query = props.initialQuery ?? defaultExplorerQuery();
  return { ...query, view: "calculations", calculations: query.calculations.length ? query.calculations : [{ operator: "count" }] };
};

const step = ref<Step>("query");
const draft = ref<RuleDraft>(defaultRuleDraft(startQuery()));
const query = ref<ExplorerQuery>(startQuery());
const explorer = ref<{ draft: ExplorerQuery } | null>(null);
const session = ref(0);
const destinations = ref<Destination[] | null>(null);
const creating = ref(false);

// Every opening starts over.
watch(open, (isOpen) => {
  if (!isOpen) return;
  step.value = "query";
  draft.value = defaultRuleDraft(startQuery());
  query.value = startQuery();
  session.value += 1;
  void loadSettings();
  api.destinations
    .list()
    .then((result) => (destinations.value = result.destinations))
    .catch(() => (destinations.value = []));
});

// What the explorer holds now, run or not.
const currentQuery = computed(() => explorer.value?.draft ?? query.value);
const calculation = computed(() => (currentQuery.value.calculations[0] ? calculationLabel(currentQuery.value.calculations[0]) : "value"));

// Why a step cannot be left yet; null when it is complete.
const problems = computed<Record<Step, string | null>>(() => ({
  query: !canShowOnDashboard(currentQuery.value)
    ? "The query needs a calculation with every field filled in."
    : currentQuery.value.calculations[0]?.operator === "heatmap"
      ? "A heatmap has no single value to alert on: use a percentile of the key."
      : null,
  condition: !Number.isFinite(draft.value.threshold) ? "Enter a threshold." : alertScheduleProblem(draft.value),
  details: draft.value.name.trim() ? null : "Give the rule a name.",
  preview: null,
}));
const index = computed(() => STEPS.findIndex((item) => item.id === step.value));
const reachable = (at: number) => STEPS.slice(0, at).every((item) => !problems.value[item.id]);
const problem = computed(() => problems.value[step.value]);

function go(at: number) {
  const target = STEPS[at];
  if (!target || !reachable(at)) return;
  // The rule keeps the explorer's draft as it stands when the query step is left.
  if (step.value === "query") draft.value = { ...draft.value, query: JSON.parse(JSON.stringify(currentQuery.value)) };
  step.value = target.id;
}

async function create() {
  if (STEPS.some((item) => problems.value[item.id])) return;
  creating.value = true;
  try {
    const created = await api.rules.create({ ...draft.value, name: draft.value.name.trim(), query: JSON.parse(JSON.stringify(currentQuery.value)) });
    toast.add({
      title: "Rule created",
      description: `Checked every ${created.evaluationIntervalMinutes === 1 ? "minute" : `${created.evaluationIntervalMinutes} minutes`} from now on.`,
    });
    open.value = false;
    await navigateTo(wp(`/settings/alert-rules/${created.id}`));
  } catch (error) {
    toast.add({ title: getApiError("Loglane could not create the rule.", error).message, color: "error" });
  } finally {
    creating.value = false;
  }
}
</script>

<template>
  <UModal v-model:open="open" title="New alert rule" :ui="{ content: 'sm:max-w-6xl h-[min(56rem,92vh)] flex flex-col', body: 'flex min-h-0 flex-1 flex-col p-0 sm:p-0', footer: 'justify-between' }">
    <template #header>
      <div class="flex w-full flex-col gap-4">
        <div class="flex items-center justify-between gap-3">
          <h2 class="text-base font-semibold text-(--ui-text-highlighted)">New alert rule</h2>
          <UButton color="neutral" variant="ghost" size="sm" icon="i-lucide-x" aria-label="Close" @click="open = false" />
        </div>
        <!-- The steps: done ones carry a check, the current one is filled, later ones open as the earlier complete. -->
        <ol class="grid grid-cols-4 gap-2" aria-label="Steps">
          <li v-for="(item, at) in STEPS" :key="item.id" class="min-w-0">
            <button
              type="button"
              class="group flex w-full min-w-0 flex-col gap-2 text-left disabled:cursor-not-allowed"
              :disabled="!reachable(at)"
              :aria-current="item.id === step ? 'step' : undefined"
              @click="go(at)"
            >
              <span class="h-1 w-full rounded-full transition-colors" :class="at <= index ? 'bg-(--ui-primary)' : 'bg-(--ui-border-accented)'" />
              <span class="flex min-w-0 items-center gap-2">
                <span
                  class="flex size-5 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold tabular-nums"
                  :class="
                    at < index
                      ? 'bg-(--ui-primary) text-(--ui-bg)'
                      : at === index
                        ? 'bg-(--ui-text-highlighted) text-(--ui-bg)'
                        : 'text-(--ui-text-dimmed) shadow-hairline'
                  "
                >
                  <Icon v-if="at < index" :icon="CheckIcon" class="size-3" />
                  <template v-else>{{ at + 1 }}</template>
                </span>
                <span class="flex min-w-0 flex-col">
                  <span class="truncate text-sm" :class="at === index ? 'font-medium text-(--ui-text-highlighted)' : 'text-(--ui-text-muted) group-enabled:group-hover:text-(--ui-text)'">{{ item.label }}</span>
                  <span class="hidden truncate text-xs text-(--ui-text-dimmed) sm:block">{{ item.hint }}</span>
                </span>
              </span>
            </button>
          </li>
        </ol>
      </div>
    </template>

    <template #body>
      <!-- The query step stays mounted, so its unrun edits survive going back and forth. -->
      <div v-show="step === 'query'" class="flex min-h-0 flex-1 flex-col">
        <p class="shrink-0 border-b border-(--ui-border) px-4 py-2.5 text-sm text-(--ui-text-muted) sm:px-6">
          Build the calculation to watch. The first one is alerted on; a group-by checks each group on its own (up to 50).
        </p>
        <div class="flex min-h-0 flex-1 flex-col overflow-hidden">
          <TelemetryExplorer :key="session" ref="explorer" v-model:query="query" standalone :views="['calculations']" :max-days="settings?.maxQueryDays" />
        </div>
      </div>
      <div v-if="step === 'condition'" class="min-h-0 flex-1 overflow-y-auto">
        <RuleConditionForm v-model="draft" :calculation="calculation" />
      </div>
      <div v-if="step === 'details'" class="min-h-0 flex-1 overflow-y-auto">
        <RuleDetailsForm v-model="draft" :destinations="destinations" />
      </div>
      <div v-if="step === 'preview'" class="min-h-0 flex-1 overflow-y-auto">
        <RulePreview :draft="draft" :query="currentQuery" autorun />
      </div>
    </template>

    <template #footer>
      <Button variant="ghost" size="sm" :class="index === 0 && 'invisible'" @click="go(index - 1)"><Icon :icon="ArrowLeftIcon" />Back</Button>
      <div class="flex min-w-0 items-center gap-3">
        <p v-if="problem" class="min-w-0 truncate text-sm text-(--ui-text-muted)" :title="problem">{{ problem }}</p>
        <Button v-if="step !== 'preview'" size="sm" :disabled="!!problem" @click="go(index + 1)">Next: {{ STEPS[index + 1]?.label }}</Button>
        <Button v-else size="sm" :loading="creating" @click="create">Create rule</Button>
      </div>
    </template>
  </UModal>
</template>
