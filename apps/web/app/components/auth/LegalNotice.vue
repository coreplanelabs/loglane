<script setup lang="ts">
import { useSession } from "~/composables/useSession";

const { session } = useSession();
const LINK = "text-(--ui-text-muted) underline underline-offset-4 hover:text-(--ui-text-highlighted)";
</script>

<template>
  <p v-if="session?.legal" class="text-center text-xs leading-relaxed text-(--ui-text-dimmed)">
    By continuing, you agree to the <a :href="session.legal.termsUrl" target="_blank" rel="noopener" :class="LINK">Terms of Service</a> and acknowledge the
    <a :href="session.legal.privacyUrl" target="_blank" rel="noopener" :class="LINK">Privacy Policy</a>.
  </p>
</template>
