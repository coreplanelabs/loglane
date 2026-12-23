<script setup lang="ts">
import { Logo } from "@loglane/logos";
import { Button } from "~/components/ui/button";
import { useLastSignIn } from "~/composables/useLastSignIn";
import type { AuthProviders } from "~/utils/api-types";

// GitHub and Google, when this deployment has their OAuth apps. Each is a plain link: the api worker sends the
// browser on to the provider and back, then to `redirect`. `showLast` marks the one used last.
const props = defineProps<{ providers: AuthProviders; redirect: string; showLast?: boolean }>();
const { last, remember } = useLastSignIn();
const BADGE = "pointer-events-none absolute -top-2 right-2 bg-(--ui-bg-elevated) px-1.5 text-[10px] leading-4 font-medium text-(--ui-text-highlighted)";
const href = (provider: "github" | "google") => `/api/auth/${provider}?redirect=${encodeURIComponent(props.redirect)}`;
</script>

<template>
  <div v-if="providers.github || providers.google" class="space-y-4">
    <div class="grid gap-2" :class="providers.github && providers.google && 'grid-cols-2'">
      <Button v-if="providers.google" as="a" :href="href('google')" variant="secondary" size="lg" class="relative justify-center" @click="remember('google')">
        <Logo name="Google" class="size-4" />Google
        <span v-if="showLast && last === 'google'" :class="BADGE">Last used</span>
      </Button>
      <Button v-if="providers.github" as="a" :href="href('github')" variant="secondary" size="lg" class="relative justify-center" @click="remember('github')">
        <Logo name="Github" class="size-4" />GitHub
        <span v-if="showLast && last === 'github'" :class="BADGE">Last used</span>
      </Button>
    </div>
    <div class="flex items-center gap-3 text-xs text-(--ui-text-dimmed)">
      <span class="h-px flex-1 bg-(--ui-border)" />or continue with email<span class="h-px flex-1 bg-(--ui-border)" />
    </div>
  </div>
</template>
