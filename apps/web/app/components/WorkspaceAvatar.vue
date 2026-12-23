<script setup lang="ts">
import { type Workspace, workspaceIconUrl } from "~/utils/workspaces";

// A workspace's icon (its company's favicon or an upload), or its initial when it has none.
const props = withDefaults(defineProps<{ workspace: Pick<Workspace, "id" | "name" | "iconUpdatedAt">; size?: "3xs" | "2xs" | "xs" | "sm" | "md" | "lg" | "xl" | "2xl" }>(), {
  size: "2xs",
});
const initial = computed(() => props.workspace.name.charAt(0).toUpperCase());
const ui = { root: "rounded-md bg-(--ui-bg-accented) border border-(--ui-border)", image: "rounded-[inherit] object-contain", fallback: "text-(--ui-text)" };
</script>

<template>
  <UAvatar :src="workspaceIconUrl(workspace) ?? undefined" :text="initial" :alt="workspace.name" :size="size" :ui="ui" />
</template>
