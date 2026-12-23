<script setup lang="ts">
// The workspace's settings are the settings index now; old links land there.
definePageMeta({ layout: "app", middleware: ["auth"] });
const route = useRoute();
await navigateTo({ path: `/${route.params.workspace}/settings`, query: route.query }, { replace: true });
</script>

<template>
  <div />
</template>
