<script setup lang="ts">
import PanelHeader from "~/components/PanelHeader.vue";
import ResizeHandle from "~/components/ResizeHandle.vue";
import { useReadOnly } from "~/composables/useReadOnly";
import { useResizablePanel } from "~/composables/useResizablePanel";
import { ArrowExpand01Icon, ChartLineIcon, Copy01Icon } from "~/utils/icons";
import { spanPagePath, traceEventsExplore } from "~/utils/panel-links";
import { tracePagePath, type WaterfallSpan } from "~/utils/telemetry/trace-waterfall";
import SpanDetails from "./SpanDetails.vue";
const wp = useWorkspacePath();

// The details of one span beside the timeline or the diagram. A diagram node can stand for several
// calls: back and forward step through those first, then on to the neighbouring span (or node) the
// parent offers through `canPrevious`/`canNext`. `flush` is for a frameless diagram that fills its container
// (the trace slideover): the panel then only draws the line between it and the diagram.
const props = withDefaults(
  defineProps<{ calls: WaterfallSpan[]; traceStartMs?: number; traceEndMs?: number; canPrevious?: boolean; canNext?: boolean; initialCallId?: string | null; flush?: boolean }>(),
  { traceStartMs: undefined, traceEndMs: undefined, canPrevious: false, canNext: false, initialCallId: null, flush: false },
);
const emit = defineEmits<{ close: []; previous: []; next: [] }>();

const index = ref(0);
watch(
  () => props.calls.map((call) => call.id).join(),
  () => {
    index.value = Math.max(
      0,
      props.calls.findIndex((call) => call.id === props.initialCallId),
    );
  },
  { immediate: true },
);
const span = computed(() => props.calls[index.value] ?? props.calls[0]);

const canGoPrevious = computed(() => index.value > 0 || props.canPrevious);
const canGoNext = computed(() => index.value < props.calls.length - 1 || props.canNext);
function previous() {
  if (index.value > 0) index.value--;
  else emit("previous");
}
function next() {
  if (index.value < props.calls.length - 1) index.value++;
  else emit("next");
}

const traceId = computed(() => span.value?.event.$metadata.traceId ?? null);
const startMs = computed(() => props.traceStartMs ?? span.value?.startMs ?? 0);
// A public snapshot links nowhere in the app: the span's page and Explorer need a session.
const readOnly = useReadOnly();
const sharePath = computed(() =>
  !readOnly && traceId.value && span.value ? wp(spanPagePath({ traceId: traceId.value, traceStartMs: startMs.value, spanId: span.value.id })) : null,
);

const toast = useToast();
const { copy } = useClipboard();
async function copyText(text: string, title: string) {
  await copy(text);
  toast.add({ title });
}
const menu = computed(() => {
  const current = span.value;
  if (!current) return [];
  const trace = traceId.value;
  const endMs = props.traceEndMs ?? current.endMs;
  return [
    [
      { label: "Copy span id", icon: Copy01Icon, onSelect: () => void copyText(current.id, "Copied the span id") },
      ...(trace ? [{ label: "Copy trace id", icon: Copy01Icon, onSelect: () => void copyText(trace, "Copied the trace id") }] : []),
    ],
    trace && !readOnly
      ? [
          { label: "Open trace page", icon: ArrowExpand01Icon, onSelect: () => void navigateTo(wp(tracePagePath({ traceId: trace, traceStartMs: startMs.value }))) },
          {
            label: "View this span's events in Explorer",
            icon: ChartLineIcon,
            onSelect: () => void navigateTo(wp(traceEventsExplore({ traceId: trace, startMs: current.startMs, endMs: current.endMs, spanId: current.id }))),
          },
          {
            label: "View the trace's events in Explorer",
            icon: ChartLineIcon,
            onSelect: () => void navigateTo(wp(traceEventsExplore({ traceId: trace, startMs: startMs.value, endMs }))),
          },
        ]
      : [],
  ].filter((group) => group.length > 0);
});

const resizer = useResizablePanel("trace-span-panel-width");
const { panel, style } = resizer;
</script>

<template>
  <aside v-if="span" ref="panel" data-span-panel class="relative flex shrink-0 flex-col border-(--ui-border)" :class="flush ? 'border-l' : 'border-y border-r'" :style="style">
    <ResizeHandle :resizer="resizer" label="Resize the span details" />
    <PanelHeader
      class="shrink-0 border-b border-(--ui-border)"
      :can-previous="canGoPrevious"
      :can-next="canGoNext"
      :previous-label="calls.length > 1 && index > 0 ? 'Previous call' : 'Previous span'"
      :next-label="calls.length > 1 && index < calls.length - 1 ? 'Next call' : 'Next span'"
      :share-path="sharePath"
      :menu="menu"
      close-label="Close the span details"
      @previous="previous"
      @next="next"
      @close="emit('close')"
    >
      <template v-if="calls.length > 1" #nav>
        <span class="ml-1 text-xs tabular-nums text-(--ui-text-muted)">Call {{ index + 1 }} of {{ calls.length }}</span>
      </template>
      <template #title>
        <SpanDetails :span="span" title-only />
      </template>
    </PanelHeader>
    <div class="flex min-h-0 flex-1 flex-col overflow-y-auto p-4 sm:px-5">
      <SpanDetails :span="span" />
    </div>
  </aside>
</template>
