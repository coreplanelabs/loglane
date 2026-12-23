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
import type { InvitePreview } from "~/utils/workspaces";

definePageMeta({ layout: false });
useSeoMeta({ title: "Create an account · Loglane", robots: "noindex, nofollow" });

const route = useRoute();
const api = useApi();
const { session, ensure } = useSession();
const { redirect, invite, carried, finish, message } = useAuthForm();
const { remember } = useLastSignIn();
const email = ref(typeof route.query.email === "string" ? route.query.email : "");
const password = ref("");
const submitting = ref(false);
const error = ref<string | null>(null);

// An invite link (?invite=<token>): who invited you to which workspace. The account must use the invited
// address, so the email is filled in and locked.
const preview = ref<InvitePreview | null>(null);
const inviteLoading = ref(!!invite.value);
const inviteInvalid = ref(false);

onMounted(async () => {
  if (invite.value) {
    try {
      preview.value = await api.auth.invite(invite.value);
      email.value = preview.value.email;
    } catch {
      inviteInvalid.value = true;
    } finally {
      inviteLoading.value = false;
    }
  }
  // Already signed in: accept the invite (if any) and go on.
  if ((await ensure())?.authenticated) await finish(undefined, null);
});

const title = computed(() => (preview.value ? `Join ${preview.value.workspace.name}` : "Create your account"));
const loginLink = computed(() => ({ path: "/login", query: { ...carried.value, ...(preview.value ? { email: preview.value.email } : {}) } }));
const description = computed(() => {
  if (inviteInvalid.value) return "This invite is no longer valid. You can still create an account.";
  if (!preview.value) return undefined;
  return preview.value.inviter
    ? `${preview.value.inviter} invited you to ${preview.value.workspace.name} on Loglane.`
    : `You are invited to ${preview.value.workspace.name} on Loglane.`;
});

async function submit() {
  submitting.value = true;
  error.value = null;
  try {
    const result = await api.auth.signup({ email: email.value, password: password.value });
    remember("email");
    if (result.authenticated) return await finish(result.landing, preview.value?.workspace.slug ?? null);
    await navigateTo({ path: "/verify-email", query: { email: result.email ?? email.value, ...carried.value } });
  } catch (err) {
    error.value = message(err, "Loglane could not create your account.");
  } finally {
    submitting.value = false;
  }
}
</script>

<template>
  <AuthLayout split :title="title">
    <template #description>
      <template v-if="description">{{ description }} </template>
      Already have an account?
      <NuxtLink :to="loginLink" class="font-medium text-(--ui-text-highlighted) underline-offset-4 hover:underline">Sign in</NuxtLink>
    </template>
    <div v-if="inviteLoading" class="space-y-3" aria-busy="true">
      <USkeleton class="h-9 w-full" />
      <USkeleton class="h-9 w-full" />
      <USkeleton class="h-10 w-full" />
    </div>
    <div v-else class="space-y-4">
      <ProviderButtons v-if="session" :providers="session.providers" :redirect="redirect" />
      <form class="space-y-4" @submit.prevent="submit">
        <label class="flex flex-col gap-1.5 text-xs font-medium text-(--ui-text-muted)">
          Email
          <Input v-model="email" type="email" autocomplete="email" placeholder="you@work.com" required :readonly="!!preview" :class="preview && 'text-(--ui-text-muted)'" />
        </label>
        <label class="flex flex-col gap-1.5 text-xs font-medium text-(--ui-text-muted)">
          Password
          <PasswordInput v-model="password" autocomplete="new-password" minlength="8" placeholder="Create a password" required />
          <span class="font-normal text-(--ui-text-dimmed)">At least 8 characters, with a lowercase and an uppercase letter, a number and a symbol.</span>
        </label>
        <p v-if="error" class="text-sm text-(--ui-error)" role="alert">{{ error }}</p>
        <Button type="submit" size="lg" class="w-full justify-center" :loading="submitting">Create account</Button>
      </form>
      <LegalNotice />
    </div>
  </AuthLayout>
</template>
