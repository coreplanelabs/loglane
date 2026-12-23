<script setup lang="ts">
import { Button } from "~/components/ui/button";
import { Icon } from "~/components/ui/icon";
import { useShareLink } from "~/composables/api/shares";
import { AlertCircleIcon, Clock01Icon, CopyIcon, ExternalLinkIcon, EyeIcon, RefreshIcon } from "~/utils/icons";
import { EXPIRY_OPTIONS, type ExpiryValue, expiresAtFor, shareUrl } from "~/utils/shares-types";

// Enables and disables the dashboard's public link, copies it, replaces it, and sets when it expires.
const props = defineProps<{ dashboardId: string; dashboardName: string }>();
const open = defineModel<boolean>("open", { required: true });

const toast = useToast();
const link = useShareLink(() => ({ dashboardId: props.dashboardId, widgetId: null }));
const { share, loading, busy, error } = link;
const expiry = ref<ExpiryValue>("never");
const confirming = ref<"rotate" | "revoke" | null>(null);

watch(open, (isOpen) => {
  if (!isOpen) return;
  confirming.value = null;
  expiry.value = "never";
  void link.load();
});

const url = computed(() => (share.value && import.meta.client ? shareUrl(window.location.origin, share.value.path) : ""));
const expiryItems = EXPIRY_OPTIONS.map((option) => ({ label: option.label, value: option.value }));

const enabled = computed({
  get: () => !!share.value,
  set: (on: boolean) => {
    if (on) void link.create(expiresAtFor(expiry.value, Date.now()));
    else confirming.value = "revoke";
  },
});

async function copy() {
  await navigator.clipboard.writeText(url.value);
  toast.add({ title: "Link copied" });
}

async function changeExpiry(value: ExpiryValue) {
  expiry.value = value;
  if (share.value) await link.setExpiry(expiresAtFor(value, Date.now()));
}

async function confirm() {
  const action = confirming.value;
  if (action === "rotate" && (await link.rotate())) toast.add({ title: "The old link no longer works" });
  if (action === "revoke" && (await link.revoke())) toast.add({ title: "Public link disabled" });
  confirming.value = null;
}
</script>

<template>
  <UModal v-model:open="open" :title="`Share “${dashboardName}”`" description="A public, read-only link to this dashboard.">
    <template #body>
      <div class="flex flex-col gap-4">
        <div class="flex items-start gap-2 rounded-lg bg-(--ui-warning)/10 px-3 py-2 text-sm text-(--ui-text)">
          <Icon :icon="AlertCircleIcon" class="mt-0.5 size-4 shrink-0 text-(--ui-warning)" />
          <p>Anyone with the link can see this dashboard's data, without signing in. They can pick a time range but cannot see or change the queries.</p>
        </div>

        <p v-if="error" class="text-sm text-(--ui-error)">{{ error }}</p>
        <USkeleton v-else-if="loading" class="h-10 w-full rounded-lg" />
        <template v-else>
          <label class="flex items-center justify-between gap-3 text-sm">
            <span class="font-medium text-(--ui-text-highlighted)">Public link</span>
            <span class="flex items-center gap-2">
              <span class="text-xs text-(--ui-text-muted)">{{ enabled ? "Enabled" : "Disabled" }}</span>
              <USwitch v-model="enabled" :disabled="busy" aria-label="Public link" />
            </span>
          </label>

          <div v-if="share" class="flex flex-col gap-3">
            <div class="flex gap-2">
              <UInput :model-value="url" readonly class="flex-1" aria-label="Link" @focus="(event: FocusEvent) => (event.target as HTMLInputElement).select()" />
              <Button variant="secondary" size="sm" @click="copy"><Icon :icon="CopyIcon" />Copy</Button>
              <UTooltip text="Open">
                <Button variant="ghost" size="icon-sm" aria-label="Open link" as="a" :href="url" target="_blank" rel="noopener noreferrer"><Icon :icon="ExternalLinkIcon" /></Button>
              </UTooltip>
            </div>
            <div class="flex flex-wrap items-center justify-between gap-2 text-xs text-(--ui-text-muted)">
              <span class="flex flex-wrap items-center gap-x-3 gap-y-0.5">
                <MetaItem :icon="Clock01Icon">
                  <template v-if="share.expiresAt">Expires <Timestamp :date="share.expiresAt" format="absolute" action="Expires" /></template>
                  <template v-else>Never expires</template>
                </MetaItem>
                <MetaItem v-if="share.lastViewedAt" :icon="EyeIcon">Last viewed <Timestamp :date="share.lastViewedAt" format="relative" action="Last viewed" /></MetaItem>
              </span>
            </div>
          </div>

          <USelect :model-value="expiry" :items="expiryItems" size="sm" aria-label="Expiry" :disabled="busy" @update:model-value="(value) => changeExpiry(value as ExpiryValue)" />

          <div v-if="confirming" class="flex flex-col gap-3 rounded-lg bg-(--ui-error)/10 px-3 py-3 text-sm">
            <p v-if="confirming === 'rotate'">Replace the link? The current link stops working at once, for everyone who has it.</p>
            <p v-else>Disable the public link? It stops working at once, for everyone who has it.</p>
            <div class="flex justify-end gap-2">
              <Button variant="secondary" size="sm" @click="confirming = null">Cancel</Button>
              <Button variant="destructive" size="sm" :loading="busy" @click="confirm">{{ confirming === "rotate" ? "Replace link" : "Disable" }}</Button>
            </div>
          </div>
        </template>
      </div>
    </template>
    <template #footer>
      <div class="flex w-full justify-between gap-2">
        <Button v-if="share && !confirming" variant="ghost" size="sm" @click="confirming = 'rotate'"><Icon :icon="RefreshIcon" />Replace link</Button>
        <span v-else />
        <Button variant="secondary" @click="open = false">Done</Button>
      </div>
    </template>
  </UModal>
</template>
