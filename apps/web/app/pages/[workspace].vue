<script setup lang="ts">
import { useWorkspace } from "~/composables/useWorkspace";

// Every workspace page sits under this one: the workspace middleware has resolved the slug by the time it
// renders, so a page opens only once its workspace is known, and a slug that is not one of the person's
// workspaces shows the not-found state in its place.
definePageMeta({ layout: "app", middleware: ["auth", "workspace"] });

const { current, missing } = useWorkspace();
</script>

<template>
  <NuxtPage v-if="current && !missing" />
  <WorkspaceNotFound v-else-if="missing" :slug="missing.slug" :reason="missing.reason" />
</template>
