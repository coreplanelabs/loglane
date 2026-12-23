<script setup lang="ts">
import { Button } from "~/components/ui/button";
import { Icon } from "~/components/ui/icon";
import {
  buildChartExport,
  buildChartLink,
  type ChartExportData,
  type ChartKind,
  chartExportFilename,
  chartLinkUrl,
  downloadElementPng,
  downloadJson,
  pinnedPageUrl,
} from "~/utils/chart-share";
import { FileJsonIcon, ImageDownIcon, LinkIcon, Share08Icon } from "~/utils/icons";
import type { ExplorerQuery } from "~/utils/telemetry/query";
import { useChartShareCompact } from "~/composables/useChartShareCompact";
const wp = useWorkspacePath();

// The Share menu of one chart: a link that reopens it, the data it draws as JSON, and its card as a PNG.
// A chart with a query links to /chart with the chart encoded in the URL; one without (Health) links to
// the page it is on, with the range pinned.
const props = withDefaults(
  defineProps<{
    title: string;
    kind: ChartKind;
    query?: ExplorerQuery;
    markers?: boolean;
    /** What the chart draws right now, for the JSON file and the file names. */
    data: () => ChartExportData;
    /** The element to render as the PNG (the chart's card). */
    target: () => HTMLElement | null | undefined;
    /** The page's own Share button in the breadcrumb bar, instead of the quiet one on a chart. */
    labelled?: boolean;
  }>(),
  { query: undefined, markers: true, labelled: false },
);

const compact = useChartShareCompact();
const toast = useToast();
const exporting = ref(false);

async function copyLink() {
  const now = Date.now();
  const url = props.query
    ? chartLinkUrl(`${window.location.origin}${wp("/")}`, buildChartLink({ title: props.title, query: props.query, kind: props.kind, markers: props.markers }, now))
    : pinnedPageUrl(window.location.href, now);
  try {
    await navigator.clipboard.writeText(url);
    toast.add({ title: "Link copied", description: props.query ? "It opens this chart over the same time range." : "It opens this page over the same time range." });
  } catch {
    toast.add({ title: "Loglane could not copy the link.", color: "error" });
  }
}

function exportJson() {
  try {
    const data = props.data();
    downloadJson(buildChartExport(props.title, data, props.query), chartExportFilename(props.title, data.from, data.to, "json"));
    toast.add({ title: "JSON downloaded" });
  } catch {
    toast.add({ title: "Loglane could not export the chart.", color: "error" });
  }
}

async function downloadPng() {
  const element = props.target();
  if (!element) return;
  exporting.value = true;
  try {
    const data = props.data();
    await downloadElementPng(element, chartExportFilename(props.title, data.from, data.to, "png"));
    toast.add({ title: "PNG downloaded" });
  } catch {
    toast.add({ title: "Loglane could not render the chart as an image.", color: "error" });
  } finally {
    exporting.value = false;
  }
}

const items = computed(() => [
  [
    { label: "Copy link", icon: LinkIcon, onSelect: () => void copyLink() },
    { label: "Export JSON", icon: FileJsonIcon, onSelect: exportJson },
    { label: "Download PNG", icon: ImageDownIcon, disabled: exporting.value, onSelect: () => void downloadPng() },
  ],
]);
</script>

<template>
  <UDropdownMenu :items="items" :content="{ align: 'end', side: 'bottom', sideOffset: 6 }">
    <Button v-if="labelled" variant="ghost" size="sm" data-export-ignore><Icon :icon="Share08Icon" />Share</Button>
    <Button v-else-if="compact" variant="ghost" size="icon-xs" aria-label="Share chart" class="text-(--ui-text-muted)" data-export-ignore>
      <Icon :icon="Share08Icon" />
    </Button>
    <Button v-else variant="ghost" size="xs" class="text-(--ui-text-muted)" data-export-ignore><Icon :icon="Share08Icon" />Share</Button>
  </UDropdownMenu>
</template>
