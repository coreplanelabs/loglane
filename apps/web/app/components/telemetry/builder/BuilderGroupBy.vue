<script setup lang="ts">
import { SECTION_TOOLTIPS } from "~/utils/telemetry/labels";
import { Button } from "~/components/ui/button";
import { Icon } from "~/components/ui/icon";
import { GroupIcon, PlusIcon, XIcon } from "~/utils/icons";
import BuilderSection from "./BuilderSection.vue";
import KeyPicker from "./KeyPicker.vue";
import KeyTypeMark from "./KeyTypeMark.vue";
import type { ExplorerQuery, GroupBy, ValueType } from "~/utils/telemetry/query";

const MAX_GROUP_BYS = 5;

const query = defineModel<ExplorerQuery>({ required: true });
const open = ref(true);

function setGroupBys(groupBys: GroupBy[]) {
  query.value = { ...query.value, groupBys };
}

function add(picked: { key: string; type: ValueType }) {
  open.value = true;
  if (query.value.groupBys.some((groupBy) => groupBy.value === picked.key)) return;
  setGroupBys([...query.value.groupBys, { value: picked.key, type: picked.type }]);
}

const remove = (index: number) => setGroupBys(query.value.groupBys.filter((_, at) => at !== index));
</script>

<template>
  <BuilderSection :tooltip="SECTION_TOOLTIPS.groupBy" v-model:open="open" title="Group By" :icon="GroupIcon" :count="query.groupBys.length">
    <template #add>
      <KeyPicker align="end" @pick="add">
        <Button variant="ghost" size="xs" class="text-(--ui-text-muted)" :disabled="query.groupBys.length >= MAX_GROUP_BYS"><Icon :icon="PlusIcon" />Add</Button>
      </KeyPicker>
    </template>
    <div v-for="(groupBy, index) in query.groupBys" :key="groupBy.value" class="flex items-center justify-between gap-2 rounded-md py-1 pl-3 pr-1.5 shadow-hairline">
      <span class="flex min-w-0 items-center gap-1.5 text-xs text-(--ui-text)">
        <KeyTypeMark :type="groupBy.type" />
        <span class="truncate">{{ groupBy.value }}</span>
      </span>
      <Button variant="ghost" size="icon-xs" aria-label="Remove group by" class="text-(--ui-text-muted)" @click="remove(index)">
        <Icon :icon="XIcon" />
      </Button>
    </div>
  </BuilderSection>
</template>
