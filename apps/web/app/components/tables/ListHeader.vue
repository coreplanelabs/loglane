<script setup lang="ts">
import { TABLE_GUTTER } from "~/utils/table-rows";

// The band above a list's table: its toolbar, then its filter row. The band owns the side gutter once, so its
// rows line up with the table's first column. The filter row folds open and shut, and the gap above it eases
// with it (an explicit 0 when shut: Chrome cannot ease from the default `normal`).
</script>

<template>
  <div
    data-list-header
    class="flex flex-col gap-0 py-2 transition-[row-gap] duration-200 ease-out motion-reduce:transition-none has-[[data-filter-row=open]]:gap-2"
    :class="TABLE_GUTTER.band"
  >
    <slot />
  </div>
</template>
