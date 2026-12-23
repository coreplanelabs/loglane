<script setup lang="ts">
import { useElementVisibility } from "@vueuse/core";
import { Button } from "~/components/ui/button";
import { Icon } from "~/components/ui/icon";
import { SearchIcon } from "~/utils/icons";

// The toolbar's search: an icon that opens into a field, and folds back when it is left empty. Entering a list
// puts the caret in it once (not on touch screens, where it would open the keyboard, and never taking focus
// from a field or a dialog). `/` focuses it from anywhere on the page; Esc clears it.
const model = defineModel<string>({ required: true });
const props = withDefaults(defineProps<{ label: string; placeholder?: string; autofocus?: boolean }>(), { placeholder: "Type to search…", autofocus: true });

const expanded = ref(!!model.value);
const input = useTemplateRef<HTMLInputElement>("input");
const root = useTemplateRef<HTMLElement>("root");
const visible = useElementVisibility(root);

watch(model, (value) => {
  if (value) expanded.value = true;
});

async function open() {
  expanded.value = true;
  await nextTick();
  input.value?.focus();
}

async function toggle() {
  if (expanded.value) {
    input.value?.blur();
    expanded.value = false;
    return;
  }
  await open();
}

function focusIsBusy() {
  const active = document.activeElement;
  if (!(active instanceof HTMLElement)) return false;
  return active.isContentEditable || active.matches("input, textarea, select") || !!active.closest("[role='dialog']");
}

let focusPending = props.autofocus;
watch(
  visible,
  (shown) => {
    if (!focusPending || !shown) return;
    focusPending = false;
    if (!window.matchMedia("(hover: hover)").matches || focusIsBusy()) return;
    void open();
  },
  { immediate: true },
);

function onKey(event: KeyboardEvent) {
  if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey || focusIsBusy()) return;
  event.preventDefault();
  void open();
}
onMounted(() => window.addEventListener("keydown", onKey));
onUnmounted(() => window.removeEventListener("keydown", onKey));

function collapseWhenEmpty() {
  if (!model.value) expanded.value = false;
}

function clear() {
  model.value = "";
  input.value?.blur();
  expanded.value = false;
}
</script>

<template>
  <div ref="root" class="flex shrink-0 items-center">
    <UTooltip :text="expanded ? 'Close search' : 'Search'" :kbds="expanded ? undefined : ['/']">
      <Button
        variant="ghost"
        size="icon-sm"
        :aria-label="expanded ? 'Close search' : label"
        :aria-expanded="expanded"
        :class="model && !expanded ? 'text-(--ui-text)' : 'text-(--ui-text-dimmed) hover:text-(--ui-text-muted)'"
        @mousedown.prevent
        @click="toggle"
      >
        <Icon :icon="SearchIcon" />
      </Button>
    </UTooltip>
    <div class="overflow-hidden transition-[width,opacity] duration-200 ease-out motion-reduce:transition-none" :class="expanded ? 'w-56 opacity-100' : 'pointer-events-none w-0 opacity-0'">
      <input
        ref="input"
        v-model="model"
        type="text"
        inputmode="search"
        enterkeyhint="search"
        :aria-label="label"
        :placeholder="placeholder"
        class="h-7 w-full bg-transparent px-1.5 text-[13px] text-(--ui-text) caret-(--ui-primary) outline-none placeholder:text-(--ui-text-dimmed)"
        :tabindex="expanded ? 0 : -1"
        @blur="collapseWhenEmpty"
        @keydown.esc.prevent="clear"
      />
    </div>
  </div>
</template>
