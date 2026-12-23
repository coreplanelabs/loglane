<script setup lang="ts">
import type { DropdownMenuItem } from "@nuxt/ui";
import { Button } from "~/components/ui/button";
import { Icon } from "~/components/ui/icon";
import { useWorkspace, useWorkspaces } from "~/composables/useWorkspace";
import { ChevronsUpDownIcon, PlusIcon } from "~/utils/icons";
import { workspaceIconUrl } from "~/utils/workspaces";

// The workspace switcher at the top of the sidebar: the open workspace, the
// others the person belongs to, and a new one. `compact` draws the workspace's initial alone (the small
// screen's top bar).
defineOptions({ inheritAttrs: false });
defineProps<{ compact?: boolean }>();

const { current } = useWorkspace();
const { workspaces, load } = useWorkspaces();
onMounted(() => void load().catch(() => null));
// Opening the menu refreshes the list, so a workspace joined or made elsewhere shows up.
const onOpen = (open: boolean) => {
  if (open) void load(true).catch(() => null);
};

const name = computed(() => current.value?.name ?? "Workspace");
const initial = (value: string) => value.charAt(0).toUpperCase();
const avatarUi = { root: "rounded-md bg-(--ui-bg-accented) border border-(--ui-border)", image: "rounded-[inherit] object-contain", fallback: "text-(--ui-text) text-[11px]" };

const items = computed<DropdownMenuItem[][]>(() => [
  (workspaces.value ?? (current.value ? [current.value] : [])).map((workspace) => ({
    label: workspace.name,
    avatar: { src: workspaceIconUrl(workspace) ?? undefined, text: initial(workspace.name), alt: workspace.name, size: "3xs" as const, ui: avatarUi },
    type: "checkbox" as const,
    checked: workspace.id === current.value?.id,
    onSelect: () => void navigateTo(`/${workspace.slug}`),
  })),
  [{ label: "New workspace", icon: PlusIcon, to: "/new" }],
]);
</script>

<template>
  <UDropdownMenu :items="items" :content="{ align: 'start', collisionPadding: 12 }" :ui="{ content: 'min-w-56 max-w-72', item: 'items-center' }" @update:open="onOpen">
    <template #default="{ open }">
      <Button v-bind="$attrs" variant="ghost" :size="compact ? 'icon-sm' : 'default'" :class="[open && 'bg-accent', !compact && 'min-w-0 shrink px-2']" :aria-label="compact ? name : undefined">
        <WorkspaceAvatar v-if="current" :workspace="current" />
        <UAvatar v-else :text="initial(name)" size="2xs" :ui="avatarUi" />
        <template v-if="!compact">
          <span class="truncate text-[14px] font-semibold tracking-tight text-(--ui-text-highlighted)">{{ name }}</span>
          <Icon :icon="ChevronsUpDownIcon" class="size-3.5 shrink-0 text-(--ui-text-dimmed)" />
        </template>
      </Button>
    </template>
  </UDropdownMenu>
</template>
