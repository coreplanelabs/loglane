<script setup lang="ts">
import type { HTMLAttributes } from "vue";
import { computed, nextTick, onBeforeUnmount, onMounted, provide, ref, watch } from "vue";
import type { TabsListVariants } from ".";
import { injectTabsRootContext, TabsIndicator, TabsList } from "reka-ui";
import { cn } from "../utils";
import { tabsIndicatorVariants, tabsListContextKey, tabsListVariants } from ".";

interface Props {
  variant?: TabsListVariants["variant"];
  size?: TabsListVariants["size"];
  loop?: boolean;
  class?: HTMLAttributes["class"];
}

const props = withDefaults(defineProps<Props>(), { variant: "default", size: "default", loop: true });

provide(
  tabsListContextKey,
  computed(() => ({ variant: props.variant ?? "default", size: props.size ?? "default" })),
);

// Reka's indicator spans the whole active tab, which is right for a thumb. A line follows the active tab's content
// instead (its icon, its label or both), so it is measured here from the content box that TabsTrigger draws. Offsets,
// not screen boxes: a transform on an ancestor (a dialog that scales in) would skew a screen box.
const root = injectTabsRootContext();
const line = ref<{ left: number; width: number } | null>(null);
let resizeObserver: ResizeObserver | null = null;
let mutationObserver: MutationObserver | null = null;

function measureLine() {
  const content = root.tabsList.value?.querySelector<HTMLElement>('[data-state="active"] > [data-slot="tabs-trigger-content"]');
  const trigger = content?.parentElement;
  if (props.variant !== "line" || !content || !trigger) {
    line.value = null;
    return;
  }
  line.value = { left: trigger.offsetLeft + content.offsetLeft, width: content.offsetWidth };
}

// Any tab that changes size, or a tab that comes or goes, can move the active one, so every tab's content is watched.
function observeTabs() {
  const list = root.tabsList.value;
  if (!resizeObserver || !list) return;
  resizeObserver.disconnect();
  resizeObserver.observe(list);
  for (const content of list.querySelectorAll('[data-slot="tabs-trigger-content"]')) resizeObserver.observe(content);
}

onMounted(() => {
  const list = root.tabsList.value;
  if (typeof ResizeObserver !== "undefined") resizeObserver = new ResizeObserver(() => measureLine());
  if (list && typeof MutationObserver !== "undefined") {
    mutationObserver = new MutationObserver(() => {
      observeTabs();
      measureLine();
    });
    mutationObserver.observe(list, { childList: true });
  }
  observeTabs();
  measureLine();
});
onBeforeUnmount(() => {
  resizeObserver?.disconnect();
  mutationObserver?.disconnect();
});
watch([() => root.modelValue.value, () => props.variant], () => nextTick(measureLine));
</script>

<template>
  <TabsList data-slot="tabs-list" :data-variant="variant" :data-size="size" :loop="loop" :class="cn(tabsListVariants({ variant, size }), props.class)">
    <TabsIndicator v-if="variant !== 'line'" data-slot="tabs-indicator" :class="tabsIndicatorVariants({ variant })" />
    <div
      v-else-if="line"
      data-slot="tabs-indicator"
      aria-hidden="true"
      :class="tabsIndicatorVariants({ variant })"
      :style="{ '--reka-tabs-indicator-size': `${line.width}px`, '--reka-tabs-indicator-position': `${line.left}px` }"
    />
    <slot />
  </TabsList>
</template>
