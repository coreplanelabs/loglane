<script setup lang="ts">
import { Icon } from "~/components/ui/icon";
import { MonitorIcon, MoonIcon, SunIcon } from "~/utils/icons";

// The theme switch of the pages outside the app's own chrome (sign-in, onboarding, a snapshot): System, Light, Dark. System follows
// the OS again; Light and Dark are kept.
const colorMode = useColorMode();
const options = [
  { value: "system", label: "System theme", icon: MonitorIcon },
  { value: "light", label: "Light theme", icon: SunIcon },
  { value: "dark", label: "Dark theme", icon: MoonIcon },
] as const;
</script>

<template>
  <div role="group" aria-label="Theme" class="inline-flex items-center gap-0.5 rounded-xl border border-(--ui-border) bg-(--ui-bg-elevated)/50 p-1">
    <ClientOnly>
      <button
        v-for="option in options"
        :key="option.value"
        type="button"
        :aria-label="option.label"
        :title="option.label"
        :aria-pressed="colorMode.preference === option.value"
        class="grid h-7 w-9 cursor-pointer place-items-center rounded-lg border border-transparent text-(--ui-text-dimmed) transition-colors hover:text-(--ui-text-highlighted) aria-pressed:border-(--ui-border) aria-pressed:bg-(--ui-bg) aria-pressed:text-(--ui-text-highlighted)"
        @click="colorMode.preference = option.value"
      >
        <Icon :icon="option.icon" class="size-4" />
      </button>
    </ClientOnly>
  </div>
</template>
