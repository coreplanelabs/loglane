<script setup lang="ts">
import { Background } from "@vue-flow/background";
import { VueFlow, useVueFlow } from "@vue-flow/core";
import { Icon } from "~/components/ui/icon";
import { ExpandIcon, ZoomInIcon, ZoomOutIcon } from "~/utils/icons";
import SpanSidePanel from "./SpanSidePanel.vue";
import TraceDiagramNode from "./TraceDiagramNode.vue";
import { pinchZoom } from "~/utils/telemetry/diagram-zoom";
import { useLinkedSpan } from "~/composables/telemetry/useLinkedSpan";
import { siblingIds } from "~/utils/panel-links";
import { buildDiagram } from "~/utils/telemetry/trace-diagram";
import type { Waterfall } from "~/utils/telemetry/trace-waterfall";

// `fill` takes the height it is given and drops its own frame, for a panel that already draws the edges.
const props = defineProps<{ waterfall: Waterfall; fill?: boolean }>();

const diagram = computed(() => buildDiagram(props.waterfall.spans));
const flowId = `trace-diagram-${useId()}`;
const { fitView, zoomIn, zoomOut, getViewport, setViewport } = useVueFlow(flowId);
const ZOOM_BOUNDS = { min: 0.2, max: 1.5 };

// With pan on scroll, Vue Flow zooms on a pinch only on macOS and pans on it elsewhere. A pinch is a wheel event with
// Ctrl, so the diagram zooms on every such event itself, before Vue Flow sees it.
function onWheel(event: WheelEvent) {
  if (!event.ctrlKey) return;
  event.preventDefault();
  event.stopPropagation();
  const canvas = event.currentTarget as HTMLElement;
  const box = canvas.getBoundingClientRect();
  const point = { x: event.clientX - box.left - canvas.clientLeft, y: event.clientY - box.top - canvas.clientTop };
  setViewport(pinchZoom(getViewport(), point, event, ZOOM_BOUNDS));
}

const flowNodes = computed(() => diagram.value.nodes.map((node) => ({ id: node.id, type: "span", position: { x: node.x, y: node.y }, data: node })));
const flowEdges = computed(() =>
  diagram.value.edges.map((edge) => ({
    id: edge.id,
    source: edge.source,
    target: edge.target,
    type: "smoothstep",
    markerEnd: "arrowclosed",
    style: { stroke: "var(--ui-border-accented)", strokeWidth: 1.4 },
    label: edge.count > 1 ? `${edge.count}x` : undefined,
    labelStyle: { fill: "var(--ui-text-highlighted)", fontSize: "11px", fontWeight: 500 },
    labelBgStyle: { fill: "var(--ui-bg-elevated)", stroke: "var(--ui-border)" },
    labelBgPadding: [6, 3] as [number, number],
    labelBgBorderRadius: 5,
  })),
);

const selectedNodeId = ref<string | null>(null);
const selectedCalls = computed(() => {
  const node = diagram.value.nodes.find((item) => item.id === selectedNodeId.value);
  if (!node) return [];
  return node.spanIds.flatMap((id) => props.waterfall.spans.find((span) => span.id === id) ?? []);
});

// The span panel steps on to the neighbouring nodes once a node's calls run out; a trace page link with
// ?span= (or the span the trace panel was opened on) opens the node holding that span, on that call.
const neighbours = computed(() => siblingIds(diagram.value.nodes, selectedNodeId.value, (node) => node.id));
const linkedSpan = useLinkedSpan();
watch(
  () => diagram.value.nodes.length,
  () => {
    const linked = linkedSpan.value;
    if (!linked || selectedNodeId.value !== null) return;
    const node = diagram.value.nodes.find((item) => item.spanIds.includes(linked));
    if (node) selectedNodeId.value = node.id;
  },
  { immediate: true },
);

function open(id: string) {
  selectedNodeId.value = selectedNodeId.value === id ? null : id;
}

function refit() {
  fitView({ padding: 0.15, maxZoom: 1 });
}

// A frame that changes size (a page going full screen, a window resized) fits the diagram again, so it is
// never left off to one side of the new frame.
const frame = useTemplateRef<HTMLElement>("frame");
let lastSize = "";
useResizeObserver(frame, ([entry]) => {
  if (!entry) return;
  const size = `${Math.round(entry.contentRect.width)}x${Math.round(entry.contentRect.height)}`;
  if (lastSize && size !== lastSize) requestAnimationFrame(refit);
  lastSize = size;
});
</script>

<template>
  <div class="flex" :class="fill ? 'h-full min-h-[420px]' : 'h-[520px]'">
    <div ref="frame" data-trace-frame class="relative min-w-0 flex-1 overflow-hidden" :class="!fill && 'border border-(--ui-border)'" @wheel.capture="onWheel">
      <VueFlow
        :id="flowId"
        :nodes="flowNodes"
        :edges="flowEdges"
        :nodes-draggable="false"
        :nodes-connectable="false"
        :edges-updatable="false"
        :delete-key-code="null"
        :zoom-on-double-click="false"
        :zoom-on-scroll="false"
        :pan-on-scroll="true"
        :min-zoom="ZOOM_BOUNDS.min"
        :max-zoom="ZOOM_BOUNDS.max"
        :fit-view-on-init="true"
        class="h-full w-full"
        @node-click="open($event.node.id)"
        @nodes-initialized="refit"
      >
        <template #node-span="{ data }">
          <TraceDiagramNode :node="data" :selected="selectedNodeId === data.id" />
        </template>
        <Background pattern-color="var(--ui-border-muted)" :gap="16" />
      </VueFlow>
      <div class="absolute right-2 bottom-2 z-10 flex items-center divide-x divide-(--ui-border-muted) rounded border border-(--ui-border-muted) bg-(--ui-bg-elevated)">
        <UTooltip text="Zoom out">
          <button type="button" class="flex size-8 items-center justify-center text-(--ui-text-muted) hover:text-(--ui-text)" aria-label="Zoom out" @click="zoomOut()">
            <Icon :icon="ZoomOutIcon" class="size-4" />
          </button>
        </UTooltip>
        <UTooltip text="Zoom in">
          <button type="button" class="flex size-8 items-center justify-center text-(--ui-text-muted) hover:text-(--ui-text)" aria-label="Zoom in" @click="zoomIn()">
            <Icon :icon="ZoomInIcon" class="size-4" />
          </button>
        </UTooltip>
        <UTooltip text="Center view">
          <button type="button" class="flex size-8 items-center justify-center text-(--ui-text-muted) hover:text-(--ui-text)" aria-label="Center view" @click="refit">
            <Icon :icon="ExpandIcon" class="size-4" />
          </button>
        </UTooltip>
      </div>
    </div>

    <SpanSidePanel
      v-if="selectedCalls.length"
      :calls="selectedCalls"
      :trace-start-ms="waterfall.startMs"
      :trace-end-ms="waterfall.endMs"
      :can-previous="!!neighbours.previous"
      :can-next="!!neighbours.next"
      :initial-call-id="linkedSpan"
      :flush="fill"
      @previous="selectedNodeId = neighbours.previous ?? selectedNodeId"
      @next="selectedNodeId = neighbours.next ?? selectedNodeId"
      @close="selectedNodeId = null"
    />
  </div>
</template>
