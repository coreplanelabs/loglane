<script setup lang="ts">
import { useLocalStorage, useWindowSize } from "@vueuse/core";
import type { DropdownMenuItem } from "@nuxt/ui";
import PanelHeader from "~/components/PanelHeader.vue";
import ResizeHandleBar from "~/components/ResizeHandleBar.vue";
import { SLIDEOVER_KEYBOARD_STEP, slideoverMaxWidth, slideoverWidth } from "~/utils/slideover-width";

// A panel that slides in from the right, full height, for the details of something (a marker, a trace).
// Drag its left edge (or use the arrow keys on the handle) to resize it; the width is remembered per
// `storageKey`. It closes on Escape and on a click on the page behind it, like USlideover, which it wraps.
// Its top is the shared PanelHeader: back and forward, Share, the item's menu, close, then the title.
const props = withDefaults(
  defineProps<{
    title?: string;
    storageKey: string;
    defaultWidth?: number;
    minWidth?: number;
    maxWidth?: number;
    canPrevious?: boolean;
    canNext?: boolean;
    previousLabel?: string;
    nextLabel?: string;
    hideNav?: boolean;
    sharePath?: string | null;
    /** Share opens this menu instead of copying `sharePath` (e.g. Copy link, Create snapshot…). */
    shareMenu?: DropdownMenuItem[][];
    menu?: DropdownMenuItem[][];
    /** The content brings its own header (a panel that also lives outside a slideover). */
    bare?: boolean;
  }>(),
  {
    title: "",
    defaultWidth: 640,
    minWidth: 360,
    maxWidth: 1600,
    canPrevious: false,
    canNext: false,
    previousLabel: "Previous",
    nextLabel: "Next",
    hideNav: false,
    sharePath: null,
    menu: () => [],
    bare: false,
  },
);
const emit = defineEmits<{ previous: []; next: [] }>();
const open = defineModel<boolean>("open", { required: true });
// Each opening remounts the slideover, so its teleport lands last in <body> and the panel opened last is on
// top: a Teleport keeps the place it took when it first mounted, which for the app-wide trace panel is
// before any slideover a page opens, so a trace opened from a page's slideover would sit behind it.
const mountKey = ref(0);
watch(
  open,
  (now, before) => {
    if (now && !before) mountKey.value++;
  },
  { flush: "sync" },
);

defineSlots<{
  default(): unknown;
  title(): unknown;
  subtitle(): unknown;
  nav(): unknown;
  actions(): unknown;
}>();

const { width: viewportWidth } = useWindowSize();
const preferredWidth = useLocalStorage(`loglane:slideover:${props.storageKey}`, props.defaultWidth);
const width = computed(() => slideoverWidth(preferredWidth.value, viewportWidth.value, props.minWidth, props.maxWidth));
const widest = computed(() => slideoverMaxWidth(viewportWidth.value, props.maxWidth, props.minWidth));
// The width goes on the dialog's element as an inline style; reka passes attributes it does not know through.
const contentProps = computed(() => ({ style: { width: `${width.value}px` } }) as Record<string, unknown>);
const resizing = ref(false);
let drag: { pointerId: number; x: number; width: number } | null = null;

const setWidth = (next: number) => {
  preferredWidth.value = slideoverWidth(next, viewportWidth.value, props.minWidth, props.maxWidth);
};

function startResize(event: PointerEvent) {
  if (event.button !== 0) return;
  drag = { pointerId: event.pointerId, x: event.clientX, width: width.value };
  resizing.value = true;
  (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
}

// The panel sits on the right, so a drag to the left widens it.
function resize(event: PointerEvent) {
  if (drag?.pointerId !== event.pointerId) return;
  setWidth(drag.width - (event.clientX - drag.x));
}

function endResize() {
  drag = null;
  resizing.value = false;
}

function resizeWithKeyboard(event: KeyboardEvent) {
  const sizes: Record<string, number> = {
    ArrowLeft: width.value + SLIDEOVER_KEYBOARD_STEP,
    ArrowRight: width.value - SLIDEOVER_KEYBOARD_STEP,
    Home: props.minWidth,
    End: widest.value,
  };
  const size = sizes[event.key];
  if (size === undefined) return;
  event.preventDefault();
  setWidth(size);
}
</script>

<template>
  <USlideover
    :key="mountKey"
    v-model:open="open"
    side="right"
    :title="title || 'Details'"
    :content="contentProps"
    :ui="{
      content: ['max-w-none sm:max-w-none rounded-none ring-0 sm:ring-0 shadow-none sm:shadow-none divide-y-0 border-l border-(--ui-border)', resizing ? 'select-none' : ''].join(' '),
    }"
  >
    <template #content>
      <div
        role="separator"
        tabindex="0"
        aria-label="Resize panel"
        aria-orientation="vertical"
        :aria-valuemin="minWidth"
        :aria-valuemax="widest"
        :aria-valuenow="width"
        :data-resizing="resizing || undefined"
        class="group/handle absolute inset-y-0 -left-2 z-20 w-4 cursor-ew-resize touch-none select-none outline-none"
        @pointerdown.prevent="startResize"
        @pointermove="resize"
        @pointerup="endResize"
        @pointercancel="endResize"
        @lostpointercapture="endResize"
        @keydown="resizeWithKeyboard"
      >
        <ResizeHandleBar side="right" />
      </div>
      <div v-if="bare" class="flex min-h-0 flex-1 flex-col">
        <slot />
      </div>
      <PanelHeader
        v-else
        class="shrink-0 border-b border-(--ui-border)"
        :title="title"
        :can-previous="canPrevious"
        :can-next="canNext"
        :previous-label="previousLabel"
        :next-label="nextLabel"
        :hide-nav="hideNav"
        :share-path="sharePath"
        :share-menu="shareMenu"
        :menu="menu"
        @previous="emit('previous')"
        @next="emit('next')"
        @close="open = false"
      >
        <template v-if="$slots.title" #title><slot name="title" /></template>
        <template v-if="$slots.subtitle" #subtitle><slot name="subtitle" /></template>
        <template v-if="$slots.nav" #nav><slot name="nav" /></template>
        <template v-if="$slots.actions" #actions><slot name="actions" /></template>
      </PanelHeader>
      <div v-if="!bare" class="flex min-h-0 flex-1 flex-col overflow-y-auto">
        <slot />
      </div>
    </template>
  </USlideover>
</template>
