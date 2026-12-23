<script setup lang="ts">
import type { NuxtError } from "#app";

const props = defineProps<{ error: NuxtError }>();
useSeoMeta({ title: () => (props.error.statusCode === 404 ? "Not found · Loglane" : "Error · Loglane") });
</script>

<template>
  <UApp>
    <div class="flex min-h-screen items-center justify-center px-6">
      <div class="w-full max-w-md space-y-2">
        <LoglaneMark class="mb-5 size-9" />
        <h1 class="text-[26px] leading-tight font-medium tracking-tight">{{ error.statusCode === 404 ? "This page does not exist" : "Something went wrong" }}</h1>
        <p class="text-sm text-(--ui-text-muted)">{{ error.statusCode === 404 ? "Check the address, or go back to Explorer." : error.message }}</p>
        <div class="flex gap-2 pt-4">
          <UButton color="neutral" variant="outline" label="Home" @click="clearError({ redirect: '/' })" />
          <UButton label="Open Explorer" @click="clearError({ redirect: '/explore' })" />
        </div>
      </div>
    </div>
  </UApp>
</template>
