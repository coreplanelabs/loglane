<script setup lang="ts">
import { Icon } from "~/components/ui/icon";
import { CheckIcon, ChevronDownIcon, ChevronUpIcon, CopyIcon } from "~/utils/icons";

// A block of code to copy: a bar with its label (a file, "Terminal") and Copy, then the code. `lines`, when
// given, shows that many lines with Show more for the rest; `wrap` wraps long lines instead of scrolling.
const props = defineProps<{ code: string; label?: string; wrap?: boolean; lines?: number }>();
const emit = defineEmits<{ copy: [] }>();

const expanded = ref(false);
const body = ref<HTMLElement | null>(null);
const overflows = ref(false);
const LINE_HEIGHT_EM = 1.625;
const clampStyle = computed(() => (props.lines && !expanded.value ? { maxHeight: `calc(${props.lines * LINE_HEIGHT_EM}em + 1.25rem)` } : undefined));
function measure() {
  overflows.value = !!body.value && body.value.scrollHeight > body.value.clientHeight + 1;
}
onMounted(measure);
watch(
  () => props.code,
  () => nextTick(measure),
);

const { copy } = useClipboard();
const copied = ref(false);
async function copyCode() {
  emit("copy");
  await copy(props.code);
  copied.value = true;
  setTimeout(() => (copied.value = false), 1500);
}
</script>

<template>
  <div class="overflow-hidden rounded-md border border-(--ui-border-accented) bg-(--ui-bg-muted)">
    <div class="flex items-center justify-between gap-3 border-b border-(--ui-border-accented) bg-(--ui-bg-elevated)/60 py-1.5 pr-2 pl-3">
      <span class="min-w-0 truncate font-mono text-[11px] text-(--ui-text-dimmed)">{{ label ?? "" }}</span>
      <button type="button" class="inline-flex items-center gap-1 font-mono text-[11px] text-(--ui-text-dimmed) transition-colors hover:text-(--ui-text-highlighted)" @click="copyCode">
        <Icon :icon="copied ? CheckIcon : CopyIcon" class="size-3.5" />{{ copied ? "Copied" : "Copy" }}
      </button>
    </div>
    <div class="relative">
      <pre
        ref="body"
        :style="clampStyle"
        :class="['px-3 py-2.5 font-mono text-[12.5px] leading-relaxed text-(--ui-text-highlighted)', wrap ? 'whitespace-pre-wrap break-words' : 'overflow-x-auto', clampStyle && 'overflow-hidden']"
      ><code>{{ code }}</code></pre>
      <div v-if="lines && overflows && !expanded" class="pointer-events-none absolute inset-x-0 bottom-0 h-10 bg-linear-to-t from-(--ui-bg-muted) to-transparent" />
    </div>
    <button
      v-if="lines && (overflows || expanded)"
      type="button"
      class="flex w-full items-center justify-center gap-1 border-t border-(--ui-border-accented) py-1.5 text-xs text-(--ui-text-dimmed) transition-colors hover:text-(--ui-text-highlighted)"
      @click="expanded = !expanded"
    >
      {{ expanded ? "Show less" : "Show more" }}<Icon :icon="expanded ? ChevronUpIcon : ChevronDownIcon" class="size-3.5" />
    </button>
  </div>
</template>
