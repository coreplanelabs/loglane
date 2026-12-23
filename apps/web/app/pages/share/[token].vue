<script setup lang="ts">
import SharedWidget from "~/components/shares/SharedWidget.vue";
import { usePublicShareApi } from "~/composables/api/shares";
import { provideReadOnly } from "~/composables/useReadOnly";
import { createLimiter, WIDGET_SPAN_CLASS } from "~/utils/dashboards";
import { parseEmbedOptions, presetForRange, type PublicShare, REFRESH_OPTIONS, SHARE_RANGE_PRESETS, type ShareRangeValue } from "~/utils/shares-types";

// A public link: a read-only dashboard, or with ?embed=1 just the charts on a transparent background.
// No auth middleware and no authenticated calls: the token in the URL is the only credential.
definePageMeta({ layout: "share" });

provideReadOnly();
const route = useRoute();
const router = useRouter();
const api = usePublicShareApi();
const colorMode = useColorMode();

const token = computed(() => String(route.params.token));
const options = computed(() => parseEmbedOptions(route.query));
const embed = computed(() => options.value.embed);

const share = ref<PublicShare | null>(null);
const failed = ref<"missing" | "error" | null>(null);

useSeoMeta({ title: () => (share.value ? `${share.value.name} · Loglane` : "Shared dashboard · Loglane"), robots: "noindex, nofollow", referrer: "no-referrer" });

async function load() {
  try {
    share.value = await api.get(token.value);
    failed.value = null;
  } catch (error) {
    const status = (error as { response?: { status?: number } }).response?.status ?? (error as { statusCode?: number }).statusCode;
    failed.value = status === 404 ? "missing" : "error";
  }
}

// ---------- range and refresh: presets only; the range lives in the URL ----------

const range = computed<ShareRangeValue>(() => options.value.range ?? presetForRange(share.value?.defaultRange ?? null));
const rangeItems = SHARE_RANGE_PRESETS.map((preset) => ({ label: preset.label, value: preset.value }));
const setRange = (value: ShareRangeValue) => void router.replace({ query: { ...route.query, range: value } });

const refreshSeconds = ref(options.value.refresh);
const refreshItems = REFRESH_OPTIONS.map((option) => ({ label: option.label, value: option.value as number }));
const tick = ref(0);
const limit = createLimiter(4);
let timer: ReturnType<typeof setInterval> | null = null;
watch(
  refreshSeconds,
  (seconds) => {
    if (timer) clearInterval(timer);
    timer = seconds > 0 ? setInterval(() => (tick.value += 1), seconds * 1000) : null;
  },
  { immediate: true },
);

// ---------- embed look: forced theme, transparent background ----------

// `theme` forces the colour mode without saving it as the visitor's preference. The colour-mode module
// un-forces it after every navigation (a range change is one), so it is applied again after each.
type ColorModeState = { forced: boolean; value: string };
const mode = colorMode as unknown as ColorModeState;
function applyTheme() {
  const theme = options.value.theme;
  if (!theme) return;
  mode.forced = true;
  mode.value = theme;
}
const stopThemeHook = router.afterEach(() => applyTheme());

let restore: (() => void) | null = null;
onMounted(() => {
  void load();
  const root = document.documentElement;
  const previous = { forced: mode.forced, value: mode.value, html: root.style.background, body: document.body.style.background };
  applyTheme();
  if (embed.value) {
    root.style.background = "transparent";
    document.body.style.background = "transparent";
  }
  restore = () => {
    mode.forced = previous.forced;
    mode.value = previous.value;
    root.style.background = previous.html;
    document.body.style.background = previous.body;
  };
});
onBeforeUnmount(() => {
  if (timer) clearInterval(timer);
  stopThemeHook();
  restore?.();
});

const single = computed(() => share.value?.kind === "widget" || share.value?.widgets.length === 1);
</script>

<template>
  <!-- Embedded: the chart and nothing else. -->
  <div v-if="embed" class="flex min-h-dvh flex-col p-2">
    <p v-if="failed" class="m-auto text-sm text-(--ui-text-muted)">{{ failed === "missing" ? "This link does not exist or has been disabled." : "This chart could not be loaded." }}</p>
    <USkeleton v-else-if="!share" class="h-full min-h-40 w-full" />
    <SharedWidget v-else-if="single && share.widgets[0]" :token="token" :widget="share.widgets[0]" :last="range" :tick="tick" :limit="limit" bare class="flex-1" />
    <div v-else class="overflow-hidden border-t border-(--ui-border)">
      <div class="-mr-px grid grid-cols-1 lg:grid-cols-12">
        <SharedWidget
          v-for="widget in share.widgets"
          :key="widget.id"
          class="border-r border-b border-(--ui-border)"
          :class="WIDGET_SPAN_CLASS[widget.width]"
          :token="token"
          :widget="widget"
          :last="range"
          :tick="tick"
          :limit="limit"
        />
      </div>
    </div>
  </div>

  <!-- Read-only dashboard. -->
  <div v-else class="flex min-h-dvh flex-col bg-(--ui-bg)">
    <header class="flex flex-wrap items-center justify-between gap-3 border-b border-(--ui-border) px-3 pt-5 pb-4 sm:px-6">
      <div class="min-w-0">
        <USkeleton v-if="!share && !failed" class="h-6 w-56" />
        <h1 v-else class="truncate text-lg font-semibold tracking-tight text-(--ui-text-highlighted)">{{ share?.name ?? "Shared dashboard" }}</h1>
        <p v-if="share?.description" class="mt-0.5 text-sm text-(--ui-text-muted)">{{ share.description }}</p>
      </div>
      <div v-if="share" class="flex items-center gap-2">
        <USelect :model-value="range" :items="rangeItems" size="sm" class="w-40" aria-label="Time range" @update:model-value="(value) => setRange(value as ShareRangeValue)" />
        <USelect v-model="refreshSeconds" :items="refreshItems" size="sm" class="w-44" aria-label="Auto-refresh" />
      </div>
    </header>

    <!-- Widgets edge to edge: no gaps, one shared hairline between neighbours, the last line clipped at the window's edge. -->
    <main class="flex-1">
      <div v-if="failed" class="mx-auto mt-16 flex max-w-sm flex-col items-center gap-2 px-6 text-center">
        <p class="text-sm font-medium text-(--ui-text-highlighted)">{{ failed === "missing" ? "This link does not exist or has been disabled" : "This dashboard could not be loaded" }}</p>
        <p class="text-sm text-(--ui-text-muted)">{{ failed === "missing" ? "Ask whoever shared it for a new link." : "Try again in a moment." }}</p>
      </div>
      <div v-else-if="!share" class="overflow-hidden" aria-busy="true">
        <div class="-mr-px grid grid-cols-1 lg:grid-cols-12">
          <div v-for="n in 2" :key="n" class="flex min-h-64 flex-col gap-3 border-r border-b border-(--ui-border) p-4 lg:col-span-6">
            <USkeleton class="h-4 w-40" />
            <USkeleton class="w-full flex-1" />
          </div>
        </div>
      </div>
      <p v-else-if="share.widgets.length === 0" class="mt-16 text-center text-sm text-(--ui-text-muted)">This dashboard has no widgets yet.</p>
      <div v-else class="overflow-hidden">
        <div class="-mr-px grid grid-cols-1 lg:grid-cols-12">
          <SharedWidget
            v-for="widget in share.widgets"
            :key="widget.id"
            class="border-r border-b border-(--ui-border)"
            :class="share.kind === 'widget' ? 'lg:col-span-12' : WIDGET_SPAN_CLASS[widget.width]"
            :token="token"
            :widget="widget"
            :last="range"
            :tick="tick"
            :limit="limit"
          />
        </div>
      </div>
    </main>

    <footer class="flex items-center justify-center gap-1.5 px-4 py-4 text-xs text-(--ui-text-muted)">
      <NuxtLink to="/" class="flex items-center gap-1.5 hover:text-(--ui-text)"><LoglaneMark class="size-4" />Powered by Loglane</NuxtLink>
    </footer>
  </div>
</template>
