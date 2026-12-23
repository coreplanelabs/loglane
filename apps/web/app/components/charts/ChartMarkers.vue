<script setup lang="ts">
import { Icon } from "~/components/ui/icon";
import MarkerType from "~/components/markers/MarkerType.vue";
import { ArrowUpRight01Icon } from "~/utils/icons";
import { useMarkerPanel } from "~/composables/useMarkerPanel";
import { useReadOnly } from "~/composables/useReadOnly";
import { type Marker, markerColor, markerIcon, type PlacedMarker } from "~/utils/markers-types";

// Markers over a chart's plot area: a line for a point in time, a shaded band for a range. The lines and
// bands let the pointer through, so the chart's crosshair and drag-to-zoom keep working; the chip on top
// shows the marker's card on hover and opens the marker in the right-hand panel on click.
const props = defineProps<{ placed: PlacedMarker[]; top: number; height: number }>();
const panel = useMarkerPanel();
// A public page has no marker panel to open: the card on hover is all there is.
const readOnly = useReadOnly();
// The panel steps through this chart's markers in time order.
const inOrder = computed(() => [...props.placed].sort((a, b) => a.marker.startTime - b.marker.startTime).map((item) => item.marker));
const openMarker = (marker: Marker) => {
  if (!readOnly) panel.open(marker, inOrder.value);
};
// The chip at the top of the plot that names a marker's kind: hovering it shows the card, a click opens the panel.
const CHIP = 14;
</script>

<template>
  <div class="pointer-events-none absolute inset-0" aria-label="Markers">
    <template v-for="{ marker, x, width } in placed" :key="marker.id">
      <!-- A range: a faint band with a thin edge along its top. -->
      <template v-if="width > 0">
        <div class="absolute opacity-[0.07]" :style="{ left: `${x}px`, width: `${width}px`, top: `${top}px`, height: `${height}px`, backgroundColor: markerColor(marker.type) }" />
        <div class="absolute h-px opacity-60" :style="{ left: `${x}px`, width: `${width}px`, top: `${top}px`, backgroundColor: markerColor(marker.type) }" />
      </template>
      <!-- A point: a thin solid line from under the chip to the axis. -->
      <div
        v-else
        class="absolute w-px opacity-45"
        :style="{ left: `${x}px`, top: `${top + CHIP}px`, height: `${Math.max(0, height - CHIP)}px`, backgroundColor: markerColor(marker.type) }"
      />
      <UPopover mode="hover" :open-delay="100" :close-delay="150" :content="{ side: 'top', sideOffset: 4 }">
        <button
          type="button"
          class="pointer-events-auto absolute flex -translate-x-1/2 items-center justify-center rounded-[4px] border bg-(--ui-bg) transition-[transform,background-color] duration-100 hover:scale-110 hover:bg-(--ui-bg-elevated)"
          :style="{ left: `${x + 0.5}px`, top: `${top}px`, width: `${CHIP}px`, height: `${CHIP}px`, borderColor: `color-mix(in oklab, ${markerColor(marker.type)} 55%, transparent)` }"
          :class="!readOnly && 'cursor-pointer'"
          :aria-label="`Marker: ${marker.name}`"
          @mousedown.stop
          @click.stop="openMarker(marker)"
        >
          <Icon :icon="markerIcon(marker.type)" class="size-2.5" :style="{ color: markerColor(marker.type) }" />
        </button>
        <template #content>
          <div class="flex max-w-72 flex-col gap-1.5 p-3 text-sm">
            <div class="flex items-center justify-between gap-3">
              <MarkerType :type="marker.type" />
              <span v-if="marker.service" class="truncate font-mono text-xs text-(--ui-text-muted)">{{ marker.service }}</span>
            </div>
            <p class="font-medium text-(--ui-text-highlighted)">{{ marker.name }}</p>
            <p class="text-xs text-(--ui-text-muted)">
              <Timestamp :date="marker.startTime" format="datetime" />
              <template v-if="marker.endTime !== null"> to <Timestamp :date="marker.endTime" format="datetime" /></template>
            </p>
            <p v-if="marker.description" class="line-clamp-3 text-xs text-(--ui-text-muted)">{{ marker.description }}</p>
            <div v-if="!readOnly || marker.url" class="mt-1 flex items-center gap-3 text-xs">
              <button v-if="!readOnly" type="button" class="inline-flex cursor-pointer items-center gap-1 hover:underline" @click="openMarker(marker)">Details</button>
              <a v-if="marker.url" :href="marker.url" target="_blank" rel="noopener noreferrer" class="inline-flex items-center gap-1 hover:underline">
                Open link<Icon :icon="ArrowUpRight01Icon" />
              </a>
            </div>
          </div>
        </template>
      </UPopover>
    </template>
  </div>
</template>
