<script setup lang="ts">
import AuthLayout from "~/components/auth/AuthLayout.vue";
import { Button } from "~/components/ui/button";
import { Icon } from "~/components/ui/icon";
import { useWorkspaces } from "~/composables/useWorkspace";
import { ChevronRightIcon, PlusIcon } from "~/utils/icons";

// What a workspace URL shows when its slug is not one of the person's workspaces: their workspaces to pick
// from instead, and a way to make a new one.
const props = defineProps<{ slug: string; reason: string }>();

const { workspaces, load } = useWorkspaces();
const loading = ref(!workspaces.value);
onMounted(async () => {
  await load().catch(() => null);
  loading.value = false;
});

const title = computed(() => (props.reason === "not-found" ? "Workspace not found" : "Could not open the workspace"));
const description = computed(() => (props.reason === "not-found" ? `You are not a member of a workspace at /${props.slug}.` : props.reason));
</script>

<template>
  <AuthLayout :title="title" :description="description">
    <div class="flex flex-col gap-4">
      <div v-if="loading" class="flex flex-col gap-2">
        <USkeleton v-for="n in 2" :key="n" class="h-11 w-full" />
      </div>
      <ul v-else-if="workspaces?.length" class="divide-y divide-(--ui-border) rounded-lg shadow-hairline">
        <li v-for="workspace in workspaces" :key="workspace.id">
          <NuxtLink :to="`/${workspace.slug}`" class="group flex items-center gap-3 px-3 py-2.5 hover:bg-(--ui-bg-hover)">
            <UAvatar :text="workspace.name.charAt(0).toUpperCase()" size="xs" :ui="{ root: 'rounded-md bg-(--ui-bg-accented)' }" />
            <span class="min-w-0 flex-1">
              <span class="block truncate text-sm text-(--ui-text-highlighted)">{{ workspace.name }}</span>
              <span class="block truncate font-mono text-xs text-(--ui-text-dimmed)">/{{ workspace.slug }}</span>
            </span>
            <Icon :icon="ChevronRightIcon" class="size-4 text-(--ui-text-dimmed) group-hover:text-(--ui-text)" />
          </NuxtLink>
        </li>
      </ul>
      <Button variant="secondary" as-child>
        <NuxtLink to="/new"><Icon :icon="PlusIcon" />New workspace</NuxtLink>
      </Button>
    </div>
  </AuthLayout>
</template>
