<script setup lang="ts">
import { useMembers } from "~/composables/useWorkspace";

// A person behind a record (createdBy, lastEditedBy: user ids), named from the workspace's members: their
// avatar and name, their address on hover. Someone who left the workspace reads as a former member.
const props = withDefaults(defineProps<{ userId: string | null | undefined; avatar?: boolean }>(), { avatar: true });

const { members, person, load } = useMembers();
onMounted(() => void load().catch(() => null));

const member = computed(() => person(props.userId));
const name = computed(() => member.value?.name || member.value?.email || null);
const avatarUi = { root: "bg-(--ui-bg-accented) border border-(--ui-border)", fallback: "text-(--ui-text) text-[9px] uppercase" };
</script>

<template>
  <span v-if="!userId" class="text-(--ui-text-dimmed)">No author</span>
  <span v-else-if="member" class="inline-flex min-w-0 items-center gap-1.5" :title="member.email">
    <UAvatar v-if="avatar" :src="member.avatarUrl ?? undefined" :alt="name ?? undefined" size="3xs" :ui="avatarUi" />
    <span class="truncate">{{ name }}</span>
  </span>
  <USkeleton v-else-if="!members" class="inline-block h-3.5 w-20 align-middle" />
  <span v-else class="text-(--ui-text-dimmed)">Former member</span>
</template>
