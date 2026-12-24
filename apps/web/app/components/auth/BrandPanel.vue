<script setup lang="ts">
// The left half of sign-in and sign-up on a wide screen: what Loglane is, always dark. Self-hosted installs show it
// too, so it says only what is true of every install.
</script>

<template>
  <aside class="dark relative hidden grid-rows-[auto_1fr] overflow-hidden border-r border-(--ui-border) bg-(--ui-bg) p-12 text-(--ui-text) lg:grid">
    <div
      class="pointer-events-none absolute inset-0 opacity-[0.07]"
      style="background-image: radial-gradient(circle, var(--ui-text-highlighted) 1px, transparent 1px); background-size: 24px 24px"
      aria-hidden="true"
    />
    <NuxtLink to="/" class="relative inline-flex self-start text-(--ui-text-highlighted)"><LoglaneLogo class="h-6" /></NuxtLink>
    <div class="relative grid max-w-2xl content-end">
      <p class="text-[min(5.5vw,4rem)] leading-[1.05] font-medium tracking-tight text-(--ui-text-highlighted)">
        Observability
        <span class="block text-(--ui-primary)">built for agents</span>
      </p>
      <p class="mt-5 max-w-lg text-lg leading-relaxed text-(--ui-text-muted)">Your coding agent can query every log, trace and metric, find what broke and check that the fix worked.</p>
      <p class="mt-6 text-sm text-(--ui-text-dimmed)">Open source · OpenTelemetry-native · You choose what agents can change</p>
    </div>
  </aside>
</template>
