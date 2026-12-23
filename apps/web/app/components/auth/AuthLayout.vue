<script setup lang="ts">
import BrandPanel from "~/components/auth/BrandPanel.vue";

// The frame of the sign-in pages: one narrow column in the middle. `split` puts the brand panel beside it on a wide
// screen (sign-in and sign-up); without it the logo stays at the top.
defineProps<{ title: string; description?: string; split?: boolean }>();
</script>

<template>
  <div class="min-h-dvh bg-(--ui-bg)" :class="split && 'lg:grid lg:grid-cols-[1.05fr_1fr]'">
    <BrandPanel v-if="split" />
    <div class="flex min-h-dvh flex-col">
      <header class="flex h-14 items-center justify-between px-3 sm:px-6">
        <NuxtLink to="/" class="flex items-center gap-2.5" :class="split && 'lg:invisible'">
          <LoglaneLogo class="h-5" />
        </NuxtLink>
        <ThemeSwitch />
      </header>
      <main class="flex flex-1 items-center justify-center px-6 pb-24">
        <div class="w-full max-w-sm">
          <LoglaneMark v-if="split" class="mb-5 size-9" />
          <div class="mb-7 space-y-1.5">
            <h1 class="text-[26px] leading-tight font-medium tracking-tight">{{ title }}</h1>
            <p v-if="description || $slots.description" class="text-sm text-(--ui-text-muted)"><slot name="description">{{ description }}</slot></p>
          </div>
          <slot />
        </div>
      </main>
    </div>
  </div>
</template>
