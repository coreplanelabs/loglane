<script setup lang="ts">
import { defaultExplorerQuery, encodeExplorerQuery } from "~/utils/telemetry/query";

// Traces are a view of the explorer.
definePageMeta({
  middleware: [(to) => navigateTo({ path: `/${String(to.params.workspace)}/explore`, query: { q: encodeExplorerQuery({ ...defaultExplorerQuery(), view: "traces" }) } })],
});
</script>

<template>
  <div />
</template>
