<script setup lang="ts">
import { SECTION_TOOLTIPS } from "~/utils/telemetry/labels";
import { Button } from "~/components/ui/button";
import { Icon } from "~/components/ui/icon";
import { ArrowUpDownIcon, XIcon } from "~/utils/icons";
import BuilderSection from "./BuilderSection.vue";
import OptionMenu from "./OptionMenu.vue";
import { BUILDER_FIELD } from "~/utils/telemetry/labels";
import { calculationAlias, type ExplorerQuery, isCompleteCalculation, MAX_GROUP_LIMIT, type OrderBy } from "~/utils/telemetry/query";

const DEFAULT_LIMIT = 10;

const query = defineModel<ExplorerQuery>({ required: true });

const calculations = computed(() => {
  const aliases = query.value.calculations.filter(isCompleteCalculation).map(calculationAlias);
  const fallback = aliases.length ? aliases : ["count"];
  return [...new Set(fallback)].map((alias) => ({ value: alias, label: alias }));
});
const orders = [
  { value: "desc" as const, label: "DESC" },
  { value: "asc" as const, label: "ASC" },
];

function setOrderBy(orderBy: OrderBy | undefined) {
  const next = { ...query.value };
  if (orderBy) next.orderBy = orderBy;
  else {
    delete next.orderBy;
    delete next.limit;
  }
  query.value = next;
}

function add() {
  const first = calculations.value[0];
  if (first) query.value = { ...query.value, orderBy: { value: first.value, order: "desc" }, limit: query.value.limit ?? DEFAULT_LIMIT };
}

const calculation = computed({
  get: () => query.value.orderBy?.value ?? "",
  set: (value: string) => setOrderBy({ order: query.value.orderBy?.order ?? "desc", value }),
});
const order = computed({
  get: () => query.value.orderBy?.order ?? "desc",
  set: (value: OrderBy["order"]) => setOrderBy({ value: query.value.orderBy?.value ?? "", order: value }),
});
const limit = computed({
  get: () => query.value.limit ?? DEFAULT_LIMIT,
  set: (value: number | string) => {
    const number = Math.round(Number(value));
    query.value = { ...query.value, limit: Number.isFinite(number) ? Math.min(Math.max(number, 1), MAX_GROUP_LIMIT) : DEFAULT_LIMIT };
  },
});
const stale = computed(() => !!query.value.orderBy && !calculations.value.some((option) => option.value === query.value.orderBy?.value));
</script>

<template>
  <BuilderSection :tooltip="SECTION_TOOLTIPS.orderBy" title="Order By" :icon="ArrowUpDownIcon" :count="query.orderBy ? 1 : 0" :can-add="!query.orderBy" @add="add">
    <div v-if="query.orderBy" class="rounded-md px-1.5 py-1 shadow-hairline">
      <div class="flex items-center justify-between gap-2">
        <OptionMenu v-model="calculation" :options="calculations" heading="Order by">
          <button type="button" :class="[BUILDER_FIELD, 'min-w-0 font-medium', stale ? 'text-(--ui-warning)' : 'text-(--ui-text-highlighted)']">
            <span class="truncate">{{ query.orderBy.value }}</span>
          </button>
        </OptionMenu>
        <Button variant="ghost" size="icon-xs" aria-label="Remove order" class="text-(--ui-text-muted)" @click="setOrderBy(undefined)">
          <Icon :icon="XIcon" />
        </Button>
      </div>
      <div class="flex items-center gap-1">
        <span class="w-10 shrink-0 pl-1.5 text-[11px] text-(--ui-text-dimmed)">in</span>
        <OptionMenu v-model="order" :options="orders" heading="Direction">
          <button type="button" :class="[BUILDER_FIELD, 'text-[11px] font-medium']">{{ order.toUpperCase() }}</button>
        </OptionMenu>
        <span class="text-[11px] text-(--ui-text-dimmed)">order</span>
      </div>
      <div class="flex items-center gap-1">
        <span class="w-10 shrink-0 pl-1.5 text-[11px] text-(--ui-text-dimmed)">up to</span>
        <input v-model.lazy="limit" type="number" min="1" :max="MAX_GROUP_LIMIT" :class="[BUILDER_FIELD, 'w-14 tabular-nums']" aria-label="Most results" />
        <span class="text-[11px] text-(--ui-text-dimmed)">results</span>
      </div>
      <p v-if="stale" class="px-1.5 pt-1 text-[11px] text-(--ui-warning)">No calculation has this name. Select one.</p>
    </div>
  </BuilderSection>
</template>
