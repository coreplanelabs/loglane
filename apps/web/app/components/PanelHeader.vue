<script setup lang="ts">
import type { DropdownMenuItem } from "@nuxt/ui";
import { Button } from "~/components/ui/button";
import { Icon } from "~/components/ui/icon";
import { absoluteUrl } from "~/utils/panel-links";
import { ArrowLeft01Icon, ArrowRight01Icon, EllipsisIcon, Share08Icon, XIcon } from "~/utils/icons";

// The top of every side panel: back and forward through the list the panel
// was opened from on the left; Share (copies the item's own URL), a menu of the item's actions and close
// on the right. The item's title sits under the bar, large.
const props = withDefaults(
  defineProps<{
    title?: string;
    canPrevious?: boolean;
    canNext?: boolean;
    previousLabel?: string;
    nextLabel?: string;
    /** Hides the back and forward buttons, for an item opened from no list. */
    hideNav?: boolean;
    /** The item's own path (e.g. /markers/m1): Share copies it as a full URL. */
    sharePath?: string | null;
    /** Share opens this menu instead of copying `sharePath` (e.g. Copy link, Create snapshot…). */
    shareMenu?: DropdownMenuItem[][];
    menu?: DropdownMenuItem[][];
    closeLabel?: string;
  }>(),
  { title: "", canPrevious: false, canNext: false, previousLabel: "Previous", nextLabel: "Next", hideNav: false, sharePath: null, menu: () => [], closeLabel: "Close" },
);
const emit = defineEmits<{ previous: []; next: []; close: [] }>();
defineSlots<{ title(): unknown; subtitle(): unknown; nav(): unknown; actions(): unknown }>();

const toast = useToast();
const { copy } = useClipboard();

async function share() {
  if (!props.sharePath) return;
  await copy(absoluteUrl(props.sharePath, window.location.origin));
  toast.add({ title: "Link copied" });
}

// An empty group (its items hidden, as on a read-only page) would draw a separator over nothing.
const menuGroups = computed(() => props.menu.filter((group) => group.length > 0));
const hasMenu = computed(() => menuGroups.value.length > 0);
</script>

<template>
  <div class="flex flex-col gap-2 px-4 pt-2.5 pb-4 sm:px-5">
    <div class="flex items-center justify-between gap-2">
      <div class="-ml-2 flex min-w-0 items-center gap-1">
        <!-- Phones close from the left edge, beside the arrows; wider screens close at the far right. -->
        <span class="sm:hidden">
          <Button variant="ghost" size="icon-sm" :aria-label="closeLabel" @click="emit('close')"><Icon :icon="XIcon" /></Button>
        </span>
        <template v-if="!hideNav">
          <UTooltip :text="previousLabel">
            <Button variant="link" size="icon-sm" :aria-label="previousLabel" :disabled="!canPrevious" @click="emit('previous')"><Icon :icon="ArrowLeft01Icon" /></Button>
          </UTooltip>
          <UTooltip :text="nextLabel">
            <Button variant="link" size="icon-sm" :aria-label="nextLabel" :disabled="!canNext" @click="emit('next')"><Icon :icon="ArrowRight01Icon" /></Button>
          </UTooltip>
        </template>
        <slot name="nav" />
      </div>
      <div class="flex shrink-0 items-center gap-1">
        <slot name="actions" />
        <UDropdownMenu v-if="shareMenu?.length" :items="shareMenu" :content="{ align: 'end', side: 'bottom', sideOffset: 8 }">
          <Button variant="ghost" size="sm"><Icon :icon="Share08Icon" /><span class="max-sm:sr-only">Share</span></Button>
        </UDropdownMenu>
        <Button v-else-if="sharePath" variant="ghost" size="sm" @click="share"><Icon :icon="Share08Icon" /><span class="max-sm:sr-only">Share</span></Button>
        <UDropdownMenu v-if="hasMenu" :items="menuGroups" :content="{ align: 'end', side: 'bottom', sideOffset: 8 }">
          <Button variant="ghost" size="icon-sm" aria-label="More actions"><Icon :icon="EllipsisIcon" /></Button>
        </UDropdownMenu>
        <span class="max-sm:hidden">
          <Button variant="ghost" size="icon-sm" :aria-label="closeLabel" @click="emit('close')"><Icon :icon="XIcon" /></Button>
        </span>
      </div>
    </div>
    <div v-if="title || $slots.title" class="min-w-0">
      <slot name="title">
        <h2 class="truncate text-lg font-semibold tracking-tight text-(--ui-text-highlighted)" :title="title">{{ title }}</h2>
      </slot>
      <div v-if="$slots.subtitle" class="mt-0.5 text-xs text-(--ui-text-muted)"><slot name="subtitle" /></div>
    </div>
  </div>
</template>
