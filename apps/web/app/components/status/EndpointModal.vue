<script setup lang="ts">
import { conditionProblem, MAX_CONDITIONS } from "@loglane/core/endpoint-conditions";
import DestinationPicker from "~/components/alerts/DestinationPicker.vue";
import ConditionList from "~/components/status/ConditionList.vue";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { useAlertsApi } from "~/composables/api/alerts";
import type { Destination, Endpoint, EndpointDraft, EndpointResult, EndpointTarget } from "~/utils/alerts-types";
import { getApiError } from "~/utils/api-types";

// Creates or edits an endpoint, and can try it before saving. Conditions are one per line.
const props = defineProps<{ endpoint: Endpoint | null; groups: string[]; destinations: Destination[] | null; busy?: boolean }>();
const emit = defineEmits<{ submit: [draft: EndpointDraft] }>();
const open = defineModel<boolean>("open", { required: true });
const api = useAlertsApi();

const LABEL = "text-xs font-medium text-(--ui-text-muted)";
const formId = "endpoint-modal";
const methods = ["GET", "HEAD", "POST"].map((value) => ({ value, label: value }));

const form = reactive({
  name: "",
  group: "",
  url: "",
  method: "GET" as Endpoint["method"],
  conditions: "",
  interval: "60",
  timeout: "10",
  failures: "3",
  successes: "2",
  renotify: "60",
  destinationIds: [] as string[],
  enabled: true,
});

watch(open, (isOpen) => {
  if (!isOpen) return;
  const current = props.endpoint;
  Object.assign(form, {
    name: current?.name ?? "",
    group: current?.group ?? "",
    url: current?.url ?? "",
    method: current?.method ?? "GET",
    conditions: (current?.conditions ?? ["[STATUS] == 200", "[RESPONSE_TIME] < 1000"]).join("\n"),
    interval: String(current?.intervalSeconds ?? 60),
    timeout: String(current?.timeoutSeconds ?? 10),
    failures: String(current?.failureThreshold ?? 3),
    successes: String(current?.successThreshold ?? 2),
    renotify: String(current?.renotifyMinutes ?? 60),
    destinationIds: [...(current?.destinationIds ?? [])],
    enabled: current?.enabled ?? true,
  });
  tested.value = null;
  testFailed.value = null;
});

const conditions = computed(() =>
  form.conditions
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean),
);
const within = (value: string, min: number, max: number) => Number.isInteger(Number(value)) && value !== "" && Number(value) >= min && Number(value) <= max;

// What stops a check from running, then what stops the endpoint from saving.
const targetProblem = computed(() => {
  if (!/^https?:\/\/[^\s/]+/i.test(form.url.trim())) return "Enter an http or https URL.";
  if (!conditions.value.length) return "Add a condition.";
  if (conditions.value.length > MAX_CONDITIONS) return `At most ${MAX_CONDITIONS} conditions.`;
  for (const condition of conditions.value) {
    const wrong = conditionProblem(condition);
    if (wrong) return wrong;
  }
  if (!within(form.timeout, 1, 30)) return "The timeout must be 1 to 30 seconds.";
  return null;
});
const problem = computed(() => {
  if (!form.name.trim()) return "Give it a name.";
  if (targetProblem.value) return targetProblem.value;
  if (!within(form.interval, 30, 86_400)) return "The interval must be 30 to 86400 seconds.";
  if (!within(form.failures, 1, 60) || !within(form.successes, 1, 60)) return "Checks in a row must be 1 to 60.";
  if (!within(form.renotify, 0, 10_080)) return "Reminders must be 0 to 10080 minutes apart.";
  return null;
});

const target = (): EndpointTarget => ({ url: form.url.trim(), method: form.method, conditions: conditions.value, timeoutSeconds: Number(form.timeout) });

const testing = ref(false);
const tested = ref<EndpointResult | null>(null);
const testFailed = ref<string | null>(null);
async function test() {
  testing.value = true;
  testFailed.value = null;
  try {
    tested.value = await api.endpoints.test(target());
  } catch (error) {
    tested.value = null;
    testFailed.value = getApiError("Loglane could not call the endpoint.", error).message;
  } finally {
    testing.value = false;
  }
}

function submit() {
  if (problem.value) return;
  emit("submit", {
    ...target(),
    name: form.name.trim(),
    group: form.group.trim(),
    intervalSeconds: Number(form.interval),
    failureThreshold: Number(form.failures),
    successThreshold: Number(form.successes),
    renotifyMinutes: Number(form.renotify),
    destinationIds: form.destinationIds,
    enabled: form.enabled,
  });
}
</script>

<template>
  <UModal v-model:open="open" :title="endpoint ? `Edit “${endpoint.name}”` : 'New endpoint'" description="Loglane calls it on a schedule. Failed checks in a row send an alert.">
    <template #body>
      <form :id="formId" class="flex flex-col gap-4" @submit.prevent="submit">
        <div class="flex gap-3">
          <div class="flex min-w-0 flex-1 flex-col gap-1.5">
            <label :class="LABEL" for="endpoint-name">Name</label>
            <Input id="endpoint-name" v-model="form.name" maxlength="120" placeholder="Checkout API" />
          </div>
          <div class="flex min-w-0 flex-1 flex-col gap-1.5">
            <label :class="LABEL" for="endpoint-group">Group (optional)</label>
            <Input id="endpoint-group" v-model="form.group" maxlength="60" placeholder="Core" list="endpoint-groups" />
            <datalist id="endpoint-groups"><option v-for="group in groups" :key="group" :value="group" /></datalist>
          </div>
        </div>
        <div class="flex gap-3">
          <div class="flex flex-col gap-1.5">
            <label :class="LABEL" for="endpoint-method">Method</label>
            <USelect id="endpoint-method" v-model="form.method" :items="methods" class="w-24" />
          </div>
          <div class="flex min-w-0 flex-1 flex-col gap-1.5">
            <label :class="LABEL" for="endpoint-url">URL</label>
            <Input id="endpoint-url" v-model="form.url" maxlength="2048" placeholder="https://api.example.com/health" />
          </div>
        </div>
        <div class="flex flex-col gap-1.5">
          <label :class="LABEL" for="endpoint-conditions">Conditions, one per line</label>
          <UTextarea id="endpoint-conditions" v-model="form.conditions" :rows="3" autoresize spellcheck="false" :ui="{ base: 'font-mono text-xs' }" placeholder="[BODY].status == UP" />
        </div>
        <div class="flex flex-col gap-2">
          <Button type="button" variant="secondary" size="sm" class="self-start" :loading="testing" :disabled="!!targetProblem" @click="test">Test</Button>
          <p v-if="testFailed" class="text-sm text-(--ui-error)">{{ testFailed }}</p>
          <div v-else-if="tested" class="flex flex-col gap-2 border border-(--ui-border) p-3">
            <p class="text-xs" :class="tested.ok ? 'text-(--ui-success)' : 'text-(--ui-error)'">{{ tested.ok ? "Healthy" : "Unhealthy" }} · {{ tested.status || "no response" }} · {{ tested.responseTimeMs }} ms</p>
            <p v-if="tested.error" class="text-xs break-words text-(--ui-error)">{{ tested.error }}</p>
            <ConditionList :conditions="tested.conditions" />
          </div>
        </div>
        <div class="grid grid-cols-2 gap-3">
          <div class="flex flex-col gap-1.5">
            <label :class="LABEL" for="endpoint-interval">Check every (seconds)</label>
            <Input id="endpoint-interval" v-model="form.interval" type="number" min="30" max="86400" />
          </div>
          <div class="flex flex-col gap-1.5">
            <label :class="LABEL" for="endpoint-timeout">Timeout (seconds)</label>
            <Input id="endpoint-timeout" v-model="form.timeout" type="number" min="1" max="30" />
          </div>
          <div class="flex flex-col gap-1.5">
            <label :class="LABEL" for="endpoint-failures">Failures before alerting</label>
            <Input id="endpoint-failures" v-model="form.failures" type="number" min="1" max="60" />
          </div>
          <div class="flex flex-col gap-1.5">
            <label :class="LABEL" for="endpoint-successes">Passes before recovery</label>
            <Input id="endpoint-successes" v-model="form.successes" type="number" min="1" max="60" />
          </div>
        </div>
        <div class="flex flex-col gap-1.5">
          <label :class="LABEL">Send alerts to</label>
          <DestinationPicker v-model="form.destinationIds" :destinations="destinations" />
        </div>
        <div class="flex flex-col gap-1.5">
          <label :class="LABEL" for="endpoint-renotify">Remind every (minutes, 0 for never)</label>
          <Input id="endpoint-renotify" v-model="form.renotify" type="number" min="0" max="10080" />
        </div>
        <label class="flex items-center gap-2 text-sm text-(--ui-text-highlighted)">
          <USwitch v-model="form.enabled" />
          Enabled
        </label>
      </form>
    </template>
    <template #footer>
      <div class="flex w-full items-center justify-end gap-2">
        <p v-if="problem" class="mr-auto min-w-0 text-sm text-(--ui-text-muted)">{{ problem }}</p>
        <Button variant="secondary" @click="open = false">Cancel</Button>
        <Button type="submit" :form="formId" :loading="busy" :disabled="!!problem">{{ endpoint ? "Save" : "Create" }}</Button>
      </div>
    </template>
  </UModal>
</template>
