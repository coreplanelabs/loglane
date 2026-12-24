<script setup lang="ts">
// Status used to be a settings page: old links, notifications sent before it moved among them, open it where it is now.
definePageMeta({ middleware: [(to) => navigateTo({ path: to.path.replace("/settings/status", "/status"), query: to.query }, { replace: true })] });
</script>

<template><div /></template>
