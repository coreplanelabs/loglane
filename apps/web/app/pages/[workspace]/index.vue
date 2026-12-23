<script setup lang="ts">
// A workspace's root opens Explorer.
definePageMeta({ middleware: [(to) => navigateTo({ path: `/${String(to.params.workspace)}/explore`, query: to.query }, { replace: true })] });
</script>

<template>
  <div />
</template>
