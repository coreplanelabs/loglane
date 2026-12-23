<script setup lang="ts">
import { SECTION_TOOLTIPS } from "~/utils/telemetry/labels";
import { Button } from "~/components/ui/button";
import { Icon } from "~/components/ui/icon";
import { SearchIcon, XIcon } from "~/utils/icons";
import BuilderSection from "./BuilderSection.vue";
import type { ExplorerQuery, Needle } from "~/utils/telemetry/query";

const query = defineModel<ExplorerQuery>({ required: true });
const editing = ref(!!query.value.needle);
const input = ref<HTMLInputElement | null>(null);

watch(
  () => query.value.needle,
  (needle) => {
    if (needle) editing.value = true;
  },
);

function setNeedle(needle: Needle | undefined) {
  const next = { ...query.value };
  if (needle) next.needle = needle;
  else delete next.needle;
  query.value = next;
}

const value = computed({
  get: () => query.value.needle?.value ?? "",
  set: (text: string) => setNeedle({ ...query.value.needle, value: text }),
});

function toggle(flag: "matchCase" | "isRegex") {
  const needle = query.value.needle ?? { value: "" };
  const next: Needle = { ...needle };
  if (needle[flag]) delete next[flag];
  else next[flag] = true;
  query.value = { ...query.value, needle: next };
}

async function add() {
  editing.value = true;
  await nextTick();
  input.value?.focus();
}

function remove() {
  editing.value = false;
  setNeedle(undefined);
}
</script>

<template>
  <BuilderSection :tooltip="SECTION_TOOLTIPS.search" title="Search" :icon="SearchIcon" :count="query.needle?.value ? 1 : 0" :can-add="!editing" @add="add">
    <div v-if="editing" class="flex items-center gap-1 rounded-md py-1 pl-1.5 pr-1 shadow-hairline">
      <input
        ref="input"
        v-model="value"
        class="h-6 min-w-0 flex-1 bg-transparent px-1.5 text-xs text-(--ui-text) outline-none placeholder:text-(--ui-text-dimmed)"
        placeholder="Search messages, errors and attributes"
        aria-label="Search text"
      />
      <UTooltip text="Match case">
        <Button
          :variant="query.needle?.matchCase ? 'secondary' : 'ghost'"
          size="icon-xs"
          class="w-6 justify-center text-[11px] font-semibold"
          :class="query.needle?.matchCase ? 'text-(--ui-text-highlighted)' : 'text-(--ui-text-muted)'"
          :aria-pressed="!!query.needle?.matchCase"
          aria-label="Match case"
          @click="toggle('matchCase')"
        >
          Aa
        </Button>
      </UTooltip>
      <UTooltip text="Use a regular expression">
        <Button
          :variant="query.needle?.isRegex ? 'secondary' : 'ghost'"
          size="icon-xs"
          class="w-6 justify-center font-mono text-[11px] font-semibold"
          :class="query.needle?.isRegex ? 'text-(--ui-text-highlighted)' : 'text-(--ui-text-muted)'"
          :aria-pressed="!!query.needle?.isRegex"
          aria-label="Use a regular expression"
          @click="toggle('isRegex')"
        >
          .*
        </Button>
      </UTooltip>
      <Button variant="ghost" size="icon-xs" aria-label="Remove search" class="text-(--ui-text-muted)" @click="remove">
        <Icon :icon="XIcon" />
      </Button>
    </div>
  </BuilderSection>
</template>
