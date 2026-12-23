<script setup lang="ts">
import { Button } from "~/components/ui/button";
import { Icon } from "~/components/ui/icon";
import { useShareLink } from "~/composables/api/shares";
import { AlertCircleIcon, CopyIcon, RefreshIcon, TrashIcon } from "~/utils/icons";
import {
  EXPIRY_OPTIONS,
  type ExpiryValue,
  embedUrl,
  expiresAtFor,
  iframeSnippet,
  REFRESH_OPTIONS,
  SHARE_RANGE_PRESETS,
  type ShareRangeValue,
  shareUrl,
} from "~/utils/shares-types";

// A public link to one widget, and the iframe snippet that embeds it on another site.
const props = defineProps<{ dashboardId: string; widget: { id: string; title: string } }>();
const open = defineModel<boolean>("open", { required: true });

const toast = useToast();
const link = useShareLink(() => ({ dashboardId: props.dashboardId, widgetId: props.widget.id }));
const { share, loading, busy, error } = link;
const confirming = ref<"rotate" | "revoke" | null>(null);
const expiry = ref<ExpiryValue>("never");

// Snippet options.
const width = ref("100%");
const height = ref(300);
const theme = ref<"auto" | "light" | "dark">("auto");
const range = ref<ShareRangeValue>("24h");
const refresh = ref(0);

watch(open, (isOpen) => {
  if (!isOpen) return;
  confirming.value = null;
  void link.load();
});

const origin = computed(() => (import.meta.client ? window.location.origin : ""));
const src = computed(() =>
  share.value ? embedUrl(origin.value, share.value.path, { theme: theme.value === "auto" ? null : theme.value, range: range.value, refresh: refresh.value }) : "",
);
const snippet = computed(() => (src.value ? iframeSnippet(src.value, { width: width.value.trim() || "100%", height: clampHeight(height.value), title: props.widget.title }) : ""));
const clampHeight = (value: number) => (Number.isFinite(value) ? Math.min(1200, Math.max(120, Math.round(value))) : 300);

const themeItems = [
  { label: "Follow the viewer", value: "auto" },
  { label: "Light", value: "light" },
  { label: "Dark", value: "dark" },
];
const rangeItems = SHARE_RANGE_PRESETS.map((preset) => ({ label: preset.label, value: preset.value }));
const refreshItems = REFRESH_OPTIONS.map((option) => ({ label: option.label, value: option.value as number }));
const expiryItems = EXPIRY_OPTIONS.map((option) => ({ label: option.label, value: option.value }));

async function copy(text: string, title: string) {
  await navigator.clipboard.writeText(text);
  toast.add({ title });
}

async function confirm() {
  const action = confirming.value;
  if (action === "rotate" && (await link.rotate())) toast.add({ title: "The old embed no longer works" });
  if (action === "revoke" && (await link.revoke())) toast.add({ title: "Embed disabled" });
  confirming.value = null;
}
</script>

<template>
  <UModal v-model:open="open" :title="`Embed “${widget.title}”`" description="Show this chart on another site with an iframe." :ui="{ content: 'sm:max-w-3xl' }">
    <template #body>
      <div class="flex flex-col gap-4">
        <div class="flex items-start gap-2 rounded-lg bg-(--ui-warning)/10 px-3 py-2 text-sm text-(--ui-text)">
          <Icon :icon="AlertCircleIcon" class="mt-0.5 size-4 shrink-0 text-(--ui-warning)" />
          <p>The embed is public: anyone with its link, or on a page that embeds it, can see this chart's data. The query behind it stays private.</p>
        </div>

        <p v-if="error" class="text-sm text-(--ui-error)">{{ error }}</p>
        <USkeleton v-else-if="loading" class="h-40 w-full rounded-lg" />

        <div v-else-if="!share" class="flex flex-col items-start gap-3">
          <p class="text-sm text-(--ui-text-muted)">This chart has no public link yet. Create one to get an embed snippet.</p>
          <div class="flex items-center gap-2">
            <USelect v-model="expiry" :items="expiryItems" size="sm" class="w-48" aria-label="Expiry" />
            <Button size="sm" :loading="busy" @click="link.create(expiresAtFor(expiry, Date.now()))">Create embed link</Button>
          </div>
        </div>

        <template v-else>
          <div class="grid grid-cols-2 gap-3 sm:grid-cols-5">
            <UFormField label="Width" size="sm"><UInput v-model="width" size="sm" placeholder="100%" /></UFormField>
            <UFormField label="Height (px)" size="sm"><UInput v-model.number="height" type="number" min="120" max="1200" size="sm" /></UFormField>
            <UFormField label="Theme" size="sm"><USelect v-model="theme" :items="themeItems" size="sm" class="w-full" /></UFormField>
            <UFormField label="Range" size="sm"><USelect v-model="range" :items="rangeItems" size="sm" class="w-full" /></UFormField>
            <UFormField label="Refresh" size="sm"><USelect v-model="refresh" :items="refreshItems" size="sm" class="w-full" /></UFormField>
          </div>

          <div class="flex flex-col gap-1.5">
            <div class="flex items-center justify-between">
              <span class="text-xs font-medium text-(--ui-text-muted)">Snippet</span>
              <div class="flex gap-1">
                <Button variant="ghost" size="xs" @click="copy(shareUrl(origin, share.path), 'Link copied')"><Icon :icon="CopyIcon" />Copy link</Button>
                <Button variant="secondary" size="xs" @click="copy(snippet, 'Snippet copied')"><Icon :icon="CopyIcon" />Copy snippet</Button>
              </div>
            </div>
            <UTextarea :model-value="snippet" readonly :rows="3" class="font-mono text-xs" aria-label="Embed snippet" />
          </div>

          <div class="flex flex-col gap-1.5">
            <span class="text-xs font-medium text-(--ui-text-muted)">Preview</span>
            <div class="overflow-hidden rounded-lg bg-(--ui-bg-muted) p-2">
              <iframe :key="src" :src="src" :title="widget.title" :style="{ width: width.trim() || '100%', height: `${clampHeight(height)}px` }" class="max-w-full border-0" referrerpolicy="no-referrer" />
            </div>
          </div>

          <div v-if="confirming" class="flex flex-col gap-3 rounded-lg bg-(--ui-error)/10 px-3 py-3 text-sm">
            <p v-if="confirming === 'rotate'">Replace the link? Pages that embed the current one stop showing the chart until you update their snippet.</p>
            <p v-else>Disable the embed? Pages that embed it stop showing the chart at once.</p>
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
        <div v-if="share && !confirming" class="flex gap-1">
          <Button variant="ghost" size="sm" @click="confirming = 'rotate'"><Icon :icon="RefreshIcon" />Replace link</Button>
          <Button variant="ghost" size="sm" class="text-(--ui-error)" @click="confirming = 'revoke'"><Icon :icon="TrashIcon" />Disable</Button>
        </div>
        <span v-else />
        <Button variant="secondary" @click="open = false">Done</Button>
      </div>
    </template>
  </UModal>
</template>
