<script setup lang="ts">
import { Button } from "~/components/ui/button";
import { Icon } from "~/components/ui/icon";
import { ArrowLeft01Icon, ArrowRight01Icon } from "~/utils/icons";
import { PAGE_SIZES } from "~/utils/record-list";

// Under a list: how many rows it holds, rows per page, and the page. Hidden while everything fits on one page
// of the smallest size, where it would only add noise.
const page = defineModel<number>("page", { required: true });
const perPage = defineModel<number>("perPage", { required: true });
const props = defineProps<{ totalPages: number; total: number; one: string; many: string }>();

const items = (PAGE_SIZES as readonly number[]).map((size) => ({ value: size, label: `${size} / page` }));
const visible = computed(() => props.total > (PAGE_SIZES[0] ?? 10));

function onPerPage(value: number) {
  if (value === perPage.value) return;
  perPage.value = value;
  page.value = 1;
}
</script>

<template>
  <div v-if="visible" class="flex items-center justify-between gap-2 py-2">
    <span class="text-xs text-(--ui-text-muted)"><span class="font-mono tabular-nums">{{ total }}</span> {{ total === 1 ? one : many }}</span>
    <div class="flex items-center gap-1">
      <USelectMenu
        :model-value="perPage"
        :items="items"
        value-key="value"
        :search-input="false"
        color="neutral"
        variant="ghost"
        size="sm"
        class="w-28 text-(--ui-text-muted)"
        aria-label="Rows per page"
        @update:model-value="onPerPage"
      />
      <Button variant="ghost" size="icon-sm" aria-label="Previous page" :disabled="page <= 1" @click="page = page - 1">
        <Icon :icon="ArrowLeft01Icon" />
      </Button>
      <span class="px-1 text-xs text-(--ui-text-muted)">Page <span class="font-mono tabular-nums">{{ page }}</span> of <span class="font-mono tabular-nums">{{ totalPages }}</span></span>
      <Button variant="ghost" size="icon-sm" aria-label="Next page" :disabled="page >= totalPages" @click="page = page + 1">
        <Icon :icon="ArrowRight01Icon" />
      </Button>
    </div>
  </div>
</template>
