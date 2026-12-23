<script setup lang="ts">
import { zoneLabel } from "~/utils/timezone";
import { Button } from "~/components/ui/button";
import { Icon } from "~/components/ui/icon";
import { useSnapshotsApi } from "~/composables/api/snapshots";
import { useSettings } from "~/composables/useSettings";
import { getApiError } from "~/utils/api-types";
import { CopyIcon, GlobeIcon, LockIcon } from "~/utils/icons";
import type { ShareTarget } from "~/utils/share-targets";
import { EXPIRY_OPTIONS, type ExpiryValue, expiresAtFor, shareUrl } from "~/utils/shares-types";
import type { CreateSnapshot, Snapshot, SnapshotVisibility } from "~/utils/snapshots-types";
import { formatTimestamp } from "~/utils/telemetry/results";
const wp = useWorkspacePath();

// The snapshot window: Explorer's results, a trace or a request frozen behind
// a link, with one General access switch for who can open it. A trace's or request's live link is copied
// from its Share menu, not here.
// Before the snapshot exists the switch and expiry are choices; once it exists, changing them saves at once.
// With `existing` (Settings › Snapshots, Edit visibility) it opens on that snapshot, to change who can open
// it and until when; `saved` hands each change back.
const props = defineProps<{ target?: ShareTarget; existing?: Snapshot | null; defaultTitle?: string; retentionDays?: number }>();
const open = defineModel<boolean>("open", { required: true });
const emit = defineEmits<{ saved: [snapshot: Snapshot] }>();

const api = useSnapshotsApi();
const toast = useToast();
const { settings, load: loadSettings } = useSettings();
const title = ref("");
const description = ref("");
const anyone = ref(false);
// "current": an existing snapshot's expiry, kept until another is picked.
const expiry = ref<ExpiryValue | "current">("never");
const busy = ref(false);
const error = ref<string | null>(null);
const snapshot = ref<Snapshot | null>(null);

watch(open, (isOpen) => {
  if (!isOpen) return;
  const existing = props.existing ?? null;
  title.value = existing?.title ?? props.defaultTitle ?? "";
  description.value = existing?.description ?? "";
  anyone.value = existing?.visibility === "public";
  expiry.value = existing?.expiresAt ? "current" : "never";
  error.value = null;
  snapshot.value = existing;
  if (props.retentionDays === undefined) void loadSettings();
});

const retention = computed(() => props.retentionDays ?? settings.value?.retention.days);
const kind = computed(() => props.existing?.kind ?? props.target?.kind ?? "results");
const live = computed(() => kind.value !== "results");
const noun = computed(() => kind.value);
const heading = computed(() => (props.existing ? "Edit visibility" : kind.value === "results" ? "Share results" : `Snapshot this ${noun.value}`));
const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

const subtitle = computed(() => {
  if (props.existing) return props.existing.title;
  const target = props.target;
  if (!target) return "";
  if (target.kind === "trace") return `The trace's ${plural(target.count, "span", "spans")} and their logs, frozen as they are now.`;
  if (target.kind === "request") return `The request's ${plural(target.count, "event", "events")}, frozen as they are now.`;
  const results = target.results;
  if (!results) return "Freeze what this query shows behind a link.";
  const range = `${formatTimestamp(results.timeframe.from)} – ${formatTimestamp(results.timeframe.to)} ${zoneLabel()}`;
  return `Every tab for ${range}: the charts${results.outliers ? " with the Outliers comparison" : ""}, requests, traces and raw data, and the markers, frozen as they are now.`;
});
const ready = computed(() => !!props.existing || (!!props.target && (props.target.kind !== "results" || props.target.results !== null)));
const visibility = computed<SnapshotVisibility>(() => (anyone.value ? "public" : "members"));
const expiryItems = computed(() => {
  const items: Array<{ label: string; value: ExpiryValue | "current" }> = EXPIRY_OPTIONS.map((option) => ({ label: option.label, value: option.value }));
  const at = props.existing?.expiresAt;
  return at ? [{ label: `Expires ${formatTimestamp(at)} ${zoneLabel()}`, value: "current" as const }, ...items] : items;
});
const origin = () => (import.meta.client ? window.location.origin : "");
const snapshotUrl = computed(() => (snapshot.value ? shareUrl(origin(), snapshot.value.path) : ""));

async function copy(text: string, title = "Link copied") {
  await navigator.clipboard.writeText(text);
  toast.add({ title });
}

function createBody(): CreateSnapshot | null {
  const target = props.target;
  if (!target || expiry.value === "current") return null;
  const common = { title: title.value.trim(), description: description.value.trim() || null, visibility: visibility.value, expiresAt: expiresAtFor(expiry.value, Date.now()) };
  if (target.kind === "trace") return { ...common, kind: "trace", traceId: target.traceId, range: target.range };
  if (target.kind === "request") return { ...common, kind: "request", requestId: target.requestId, range: target.range };
  const results = target.results;
  if (!results) return null;
  return {
    ...common,
    kind: "results",
    query: results.query,
    range: { from: results.timeframe.from, to: results.timeframe.to },
    outliers: results.outliers ? { selection: results.outliers } : null,
  };
}

async function create() {
  const body = createBody();
  if (!body || !body.title) return;
  busy.value = true;
  error.value = null;
  try {
    snapshot.value = await api.create(body);
    await copy(snapshotUrl.value, "Snapshot link copied");
  } catch (failure) {
    error.value = getApiError(`Loglane could not share this ${noun.value === "results" ? "query's results" : noun.value}.`, failure).message;
  } finally {
    busy.value = false;
  }
}

// After the link exists, each change is saved as it is made.
async function save(change: { description?: string | null; visibility?: SnapshotVisibility; expiresAt?: number | null }) {
  if (!snapshot.value) return;
  busy.value = true;
  try {
    snapshot.value = await api.update(snapshot.value.id, change);
    emit("saved", snapshot.value);
  } catch (failure) {
    toast.add({ title: getApiError("Loglane could not change the link.", failure).message, color: "error" });
    anyone.value = snapshot.value.visibility === "public";
  } finally {
    busy.value = false;
  }
}
// The description saves when the field is left, if it changed.
function saveDescription() {
  const next = description.value.trim() || null;
  if (snapshot.value && next !== snapshot.value.description) void save({ description: next });
}
function setAnyone(value: boolean) {
  anyone.value = value;
  void save({ visibility: value ? "public" : "members" });
}
function onExpiry(value: unknown) {
  const next = value as ExpiryValue | "current";
  if (snapshot.value) setExpiry(next);
  else if (next !== "current") expiry.value = next;
}
function setExpiry(value: ExpiryValue | "current") {
  expiry.value = value;
  if (value === "current") return;
  void save({ expiresAt: expiresAtFor(value, Date.now()) });
}
</script>

<template>
  <UModal v-model:open="open" :title="heading" :description="subtitle" :ui="{ content: 'max-w-lg' }">
    <template #body>
      <div class="flex flex-col gap-5">
        <section class="flex flex-col gap-3">
          <p v-if="!ready" class="text-sm text-(--ui-text-muted)">Run a query to share its results.</p>
          <template v-else>
            <UInput v-if="!snapshot" v-model="title" placeholder="Title" aria-label="Title" maxlength="200" class="w-full" />
            <UTextarea
              v-model="description"
              placeholder="Description (optional): what to look at, and why"
              aria-label="Description"
              :maxlength="5000"
              :rows="3"
              autoresize
              :maxrows="10"
              class="w-full"
              @blur="saveDescription"
            />

            <div class="flex flex-col gap-2 rounded-lg border border-(--ui-border) p-3">
              <p class="text-xs font-medium text-(--ui-text-muted)">General access</p>
              <label class="flex items-center gap-3">
                <Icon :icon="anyone ? GlobeIcon : LockIcon" class="size-4 shrink-0 text-(--ui-text-muted)" />
                <span class="min-w-0 flex-1">
                  <span class="block text-sm text-(--ui-text-highlighted)">Anyone with the link</span>
                  <span class="block text-xs text-(--ui-text-muted)">{{
                    anyone
                      ? live
                        ? "Enabled: anyone can view the snapshot without signing in."
                        : "Enabled: anyone can view the results and the query without signing in."
                      : "Disabled: only members can view, after signing in."
                  }}</span>
                </span>
                <USwitch :model-value="anyone" :disabled="busy" aria-label="Anyone with the link can view" @update:model-value="(value) => (snapshot ? setAnyone(value) : (anyone = value))" />
              </label>
              <USelect
                :model-value="expiry"
                :items="expiryItems"
                size="sm"
                class="w-full"
                aria-label="Link expiry"
                :disabled="busy"
                @update:model-value="onExpiry"
              />
            </div>

            <div v-if="snapshot" class="flex gap-2">
              <UInput :model-value="snapshotUrl" readonly class="flex-1" aria-label="Link to the snapshot" @focus="(event: FocusEvent) => (event.target as HTMLInputElement).select()" />
              <Button variant="secondary" size="sm" @click="copy(snapshotUrl, 'Snapshot link copied')"><Icon :icon="CopyIcon" />Copy</Button>
            </div>
            <p class="text-xs text-(--ui-text-dimmed)">
              Kept until the link expires or is deleted<template v-if="retention">, beyond the {{ retention }}-day retention</template>. {{ live ? "Events" : "Results" }} can include values such as user ids or emails.
              <NuxtLink v-if="snapshot && !existing" :to="wp('/settings/snapshots')" class="underline hover:text-(--ui-text)" @click="open = false">Manage snapshots</NuxtLink>
            </p>
            <p v-if="error" class="text-sm text-(--ui-error)">{{ error }}</p>
          </template>
        </section>
      </div>
    </template>
    <template #footer>
      <div class="flex w-full justify-end gap-2">
        <Button v-if="ready && !snapshot" :loading="busy" :disabled="!title.trim()" @click="create"><Icon :icon="CopyIcon" />Create and copy link</Button>
        <Button v-else variant="secondary" @click="open = false">Done</Button>
      </div>
    </template>
  </UModal>
</template>
