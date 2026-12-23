<script setup lang="ts">
import { Button } from "~/components/ui/button";
import { Icon } from "~/components/ui/icon";
import { CopyIcon, ListTreeIcon } from "~/utils/icons";

// The latest sample stack trace. Frames from dependencies and the runtime are dimmed so the
// application's own frames stand out, as they do in the fingerprint.
const props = defineProps<{ stacktrace: string | null }>();
const toast = useToast();

const LIBRARY =
  /(node_modules|site-packages|dist-packages|gems|pkg\/mod|vendor)\/|node:|\(internal\/|\(native\)|\/usr\/local\/go\/src\/|\/rustc\/|^\s*at (java|javax|jdk|sun|kotlin|scala)\./;
const lines = computed(() => (props.stacktrace ?? "").split(/\r?\n/).map((text, index) => ({ index, text, library: LIBRARY.test(text) })));

async function copy() {
  if (!props.stacktrace) return;
  await navigator.clipboard.writeText(props.stacktrace);
  toast.add({ title: "Stack trace copied" });
}
</script>

<template>
  <Panel title="Stack trace" :icon="ListTreeIcon" flush aria-label="Stack trace">
    <template v-if="stacktrace" #actions>
      <UTooltip text="Copy stack trace">
        <Button variant="ghost" size="icon-sm" aria-label="Copy stack trace" @click="copy"><Icon :icon="CopyIcon" /></Button>
      </UTooltip>
    </template>
    <p v-if="!stacktrace" class="px-3 py-4 text-sm text-(--ui-text-muted) sm:px-6">The latest occurrence had no stack trace. Record exceptions with their stack (exception.stacktrace) to see one here.</p>
    <pre v-else class="max-h-[28rem] overflow-auto bg-(--ui-bg-elevated)/40 px-3 py-3 font-mono text-xs leading-relaxed sm:px-6"><span
      v-for="line in lines"
      :key="line.index"
      class="block whitespace-pre"
      :class="line.library ? 'text-(--ui-text-dimmed)' : 'text-(--ui-text)'"
    >{{ line.text || " " }}</span></pre>
  </Panel>
</template>
