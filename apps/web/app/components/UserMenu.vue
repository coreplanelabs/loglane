<script setup lang="ts">
import type { DropdownMenuItem } from "@nuxt/ui";
import { Button } from "~/components/ui/button";
import { Icon } from "~/components/ui/icon";
import { useSession } from "~/composables/useSession";
import { DiscordIcon, EllipsisVerticalIcon, GithubIcon, LogOutIcon, MonitorIcon, MoonIcon, SunIcon, SunMoonIcon } from "~/utils/icons";

// The account menu at the foot of the sidebar: who is signed in, the appearance, and signing out.
const { session, logout } = useSession();
const colorMode = useColorMode();

const user = computed(() => session.value?.user ?? null);
const name = computed(() => user.value?.name || user.value?.email.split("@")[0] || "You");
const avatarUi = { root: "bg-(--ui-bg-accented) border border-(--ui-text-dimmed)", fallback: "text-(--ui-text) uppercase" };

const appearance = [
  { label: "Light", icon: SunIcon, preference: "light" },
  { label: "Dark", icon: MoonIcon, preference: "dark" },
  { label: "System", icon: MonitorIcon, preference: "system" },
] as const;

const items = computed<DropdownMenuItem[][]>(() => [
  [{ slot: "account", label: "", disabled: true }],
  [
    {
      label: "Appearance",
      icon: SunMoonIcon,
      children: appearance.map(({ label, icon, preference }) => ({
        label,
        icon,
        type: "checkbox" as const,
        checked: colorMode.preference === preference,
        onSelect(e: Event) {
          e.preventDefault();
          colorMode.preference = preference;
        },
      })),
    },
  ],
  [
    { label: "GitHub", icon: GithubIcon, to: "https://github.com/coreplanelabs/loglane", target: "_blank" },
    { label: "Discord", icon: DiscordIcon, to: "https://ply.link/discord", target: "_blank" },
  ],
  [{ label: "Sign out", icon: LogOutIcon, onSelect: logout }],
]);
</script>

<template>
  <UDropdownMenu :items="items" :content="{ side: 'top', align: 'center', collisionPadding: 12 }" :ui="{ content: 'w-(--reka-dropdown-menu-trigger-width)' }">
    <template #default="{ open }">
      <Button variant="ghost" class="w-full" :class="[open && 'bg-accent']">
        <UAvatar :src="user?.avatarUrl ?? undefined" :alt="user?.email ?? name" size="2xs" :ui="avatarUi" />
        <span class="truncate">{{ name }}</span>
        <Icon :icon="EllipsisVerticalIcon" class="ml-auto size-5" />
      </Button>
    </template>

    <template #account>
      <div class="min-w-0 text-left">
        <p>Signed in as</p>
        <p class="truncate font-medium text-(--ui-text-highlighted)">{{ user?.email ?? name }}</p>
      </div>
    </template>
  </UDropdownMenu>
</template>
