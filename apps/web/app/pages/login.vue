<script setup lang="ts">
import AuthLayout from "~/components/auth/AuthLayout.vue";
import LegalNotice from "~/components/auth/LegalNotice.vue";
import PasswordInput from "~/components/auth/PasswordInput.vue";
import ProviderButtons from "~/components/auth/ProviderButtons.vue";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { useApi } from "~/composables/useApi";
import { useAuthForm } from "~/composables/useAuthForm";
import { useLastSignIn } from "~/composables/useLastSignIn";
import { useSession } from "~/composables/useSession";

definePageMeta({ layout: false });
useSeoMeta({ title: "Sign in · Loglane", robots: "noindex, nofollow" });

const route = useRoute();
const api = useApi();
const { session, refresh } = useSession();
const { redirect, carried, finish, message } = useAuthForm();
const { remember } = useLastSignIn();
const email = ref(typeof route.query.email === "string" ? route.query.email : "");
const password = ref("");
const submitting = ref(false);
const ready = ref(false);
const unreachable = ref(false);

// What GitHub or Google sign-in came back with, from the api worker's redirect.
const OAUTH_ERRORS: Record<string, string> = {
  oauth_cancelled: "Sign-in was cancelled.",
  oauth_expired: "That sign-in took too long. Try again.",
  oauth_no_email: "Your account has no email address Loglane can use. Add one to it, or sign up with your email.",
  oauth_email_unverified: "An account with this email already exists. Verify the email with the provider, then sign in again, or sign in with your password.",
  oauth_not_configured: "That sign-in method is not set up on this deployment.",
  oauth_failed: "Loglane could not sign you in. Try again.",
};
const error = ref<string | null>(typeof route.query.error === "string" ? (OAUTH_ERRORS[route.query.error] ?? OAUTH_ERRORS.oauth_failed!) : null);

onMounted(async () => {
  const current = await refresh();
  unreachable.value = current === null;
  if (current?.authenticated) return navigateTo(redirect.value, { replace: true });
  ready.value = true;
});

async function submit() {
  submitting.value = true;
  error.value = null;
  try {
    const result = await api.auth.login({ email: email.value, password: password.value });
    remember("email");
    await finish(result.landing);
  } catch (err) {
    const data = (err as { data?: { reason?: string; email?: string } }).data;
    if (data?.reason === "email_not_verified") {
      await navigateTo({ path: "/verify-email", query: { email: data.email ?? email.value, ...carried.value, resent: "1" } });
      return;
    }
    error.value = message(err, "Loglane could not sign you in.");
  } finally {
    submitting.value = false;
  }
}

const withRedirect = (path: string) => ({ path, query: { ...carried.value, ...(email.value ? { email: email.value } : {}) } });
</script>

<template>
  <AuthLayout v-if="!ready" split title="Welcome back">
    <div class="space-y-3" aria-busy="true" aria-label="Checking your session">
      <USkeleton class="h-10 w-full" />
      <USkeleton class="h-9 w-full" />
      <USkeleton class="h-9 w-full" />
      <USkeleton class="h-10 w-full" />
    </div>
  </AuthLayout>
  <AuthLayout v-else-if="unreachable" title="Loglane cannot reach its API">
    <p class="text-sm text-(--ui-text-muted)">The web worker could not reach the <code class="font-mono text-xs">loglane-api</code> worker. Check that it is deployed, then try again.</p>
    <Button class="mt-4" @click="$router.go(0)">Try again</Button>
  </AuthLayout>
  <AuthLayout v-else split title="Welcome back">
    <template #description>
      New to Loglane?
      <NuxtLink :to="withRedirect('/signup')" class="font-medium text-(--ui-text-highlighted) underline-offset-4 hover:underline">Create an account</NuxtLink>
    </template>
    <div class="space-y-4">
      <ProviderButtons v-if="session" :providers="session.providers" :redirect="redirect" show-last />
      <form class="space-y-4" @submit.prevent="submit">
        <label class="flex flex-col gap-1.5 text-xs font-medium text-(--ui-text-muted)">
          Email
          <Input v-model="email" type="email" autocomplete="email" placeholder="you@work.com" required :autofocus="!session?.providers.github && !session?.providers.google" />
        </label>
        <label class="flex flex-col gap-1.5 text-xs font-medium text-(--ui-text-muted)">
          <span class="flex items-baseline justify-between">
            Password
            <NuxtLink :to="withRedirect('/forgot-password')" class="font-normal text-(--ui-text-muted) hover:text-(--ui-text-highlighted)">Forgot password?</NuxtLink>
          </span>
          <PasswordInput v-model="password" autocomplete="current-password" placeholder="Enter your password" required />
        </label>
        <p v-if="error" class="text-sm text-(--ui-error)" role="alert">{{ error }}</p>
        <Button type="submit" size="lg" class="w-full justify-center" :loading="submitting">Sign in</Button>
      </form>
      <LegalNotice />
    </div>
  </AuthLayout>
</template>
