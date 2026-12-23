<script setup lang="ts">
import { Button } from "~/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuFilter,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "~/components/ui/dropdown-menu";
import { Icon } from "~/components/ui/icon";
import { PanelLeftRightDashedIcon } from "~/utils/icons";
import { BUILT_IN_COLUMNS } from "~/utils/telemetry/trace-columns";

const MAX_KEYS = 200;

const props = defineProps<{ keys: string[] }>();
const shown = defineModel<string[]>({ required: true });

const term = ref("");
const needle = computed(() => term.value.trim().toLowerCase());
const builtIns = computed(() => BUILT_IN_COLUMNS.filter((column) => column.label.toLowerCase().includes(needle.value)));
const matches = computed(() => props.keys.filter((key) => key.toLowerCase().includes(needle.value)));

function toggle(id: string, on: boolean) {
  shown.value = on ? [...shown.value.filter((item) => item !== id), id] : shown.value.filter((item) => item !== id);
}
</script>

<template>
  <DropdownMenu @update:open="(open) => !open && (term = '')">
    <DropdownMenuTrigger as-child>
      <Button variant="ghost" size="icon-sm" aria-label="Columns" title="Columns" class="text-(--ui-text-dimmed) hover:text-(--ui-muted)">
        <Icon :icon="PanelLeftRightDashedIcon" />
      </Button>
    </DropdownMenuTrigger>
    <DropdownMenuContent align="start" class="w-80">
      <DropdownMenuFilter v-model="term" placeholder="Search columns…" />
      <template v-if="builtIns.length">
        <DropdownMenuLabel class="text-xs font-medium text-(--ui-text-muted)">Span</DropdownMenuLabel>
        <DropdownMenuCheckboxItem
          v-for="column in builtIns"
          :key="column.id"
          :model-value="shown.includes(column.id)"
          :text-value="column.label"
          @update:model-value="(on) => toggle(column.id, on)"
          @select="(event) => event.preventDefault()"
        >
          {{ column.label }}
        </DropdownMenuCheckboxItem>
      </template>
      <DropdownMenuSeparator v-if="builtIns.length && matches.length" />
      <template v-if="matches.length">
        <DropdownMenuLabel class="text-xs font-medium text-(--ui-text-muted)">Attributes</DropdownMenuLabel>
        <DropdownMenuCheckboxItem
          v-for="key in matches.slice(0, MAX_KEYS)"
          :key="key"
          :model-value="shown.includes(key)"
          :text-value="key"
          @update:model-value="(on) => toggle(key, on)"
          @select="(event) => event.preventDefault()"
        >
          <span class="min-w-0 truncate font-mono text-xs">{{ key }}</span>
        </DropdownMenuCheckboxItem>
      </template>
      <p v-if="!builtIns.length && !matches.length" class="p-2.5 text-center text-[13px] text-(--ui-text-muted)">No span in this trace has a key that matches.</p>
    </DropdownMenuContent>
  </DropdownMenu>
</template>
