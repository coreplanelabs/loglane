<script setup lang="ts">
import AuthLayout from "~/components/auth/AuthLayout.vue";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { useApi } from "~/composables/useApi";
import { useAuthForm } from "~/composables/useAuthForm";

definePageMeta({ layout: false });
useSeoMeta({ title: "Reset your password · Loglane", robots: "noindex, nofollow" });

// Two steps on one page: the email to send a reset code to, then the code and a new password.
const route = useRoute();
const api = useApi();
const { redirect, finish, message } = useAuthForm();
const email = ref(typeof route.query.email === "string" ? route.query.email : "");
const code = ref("");
const password = ref("");
const sent = ref(false);
const submitting = ref(false);
const error = ref<string | null>(null);

async function send() {
  submitting.value = true;
  error.value = null;
  try {
    await api.auth.forgotPassword(email.value);
    sent.value = true;
  } catch (err) {
    error.value = message(err, "Loglane could not send a reset code.");
  } finally {
    submitting.value = false;
  }
}

async function reset() {
  submitting.value = true;
  error.value = null;
  try {
    const result = await api.auth.resetPassword({ email: email.value, code: code.value, password: password.value });
    await finish(result.landing);
  } catch (err) {
    error.value = message(err, "Loglane could not reset your password.");
  } finally {
    submitting.value = false;
  }
}

watch(code, (value) => {
  const digits = value.replace(/\D/g, "").slice(0, 6);
  if (digits !== value) code.value = digits;
});
</script>

<template>
  <AuthLayout v-if="!sent" title="Reset your password" description="We'll email you a code to choose a new password.">
    <form class="space-y-4" @submit.prevent="send">
      <label class="flex flex-col gap-1.5 text-xs font-medium text-(--ui-text-muted)">
        Email
        <Input v-model="email" type="email" autocomplete="email" required autofocus />
      </label>
      <p v-if="error" class="text-sm text-(--ui-error)" role="alert">{{ error }}</p>
      <Button type="submit" size="lg" class="w-full justify-center" :loading="submitting">Send code</Button>
    </form>
    <p class="mt-4 text-sm text-(--ui-text-muted)">
      <NuxtLink :to="{ path: '/login', query: { redirect, email: email || undefined } }" class="text-(--ui-text-highlighted) underline-offset-4 hover:underline">Back to sign in</NuxtLink>
    </p>
  </AuthLayout>
  <AuthLayout v-else title="Check your email" description="code">
    <template #description>
      If <span class="text-(--ui-text-highlighted)">{{ email }}</span> has an account, we sent it a 6-digit code. It expires in 15 minutes.
    </template>
    <form class="space-y-4" @submit.prevent="reset">
      <label class="flex flex-col gap-1.5 text-xs font-medium text-(--ui-text-muted)">
        Code
        <Input v-model="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="\d{6}" required autofocus class="font-mono tracking-[0.3em]" />
      </label>
      <label class="flex flex-col gap-1.5 text-xs font-medium text-(--ui-text-muted)">
        New password
        <Input v-model="password" type="password" autocomplete="new-password" minlength="8" required />
        <span class="font-normal text-(--ui-text-dimmed)">At least 8 characters, with a lowercase and an uppercase letter, a number and a symbol.</span>
      </label>
      <p v-if="error" class="text-sm text-(--ui-error)" role="alert">{{ error }}</p>
      <Button type="submit" size="lg" class="w-full justify-center" :loading="submitting" :disabled="code.length !== 6">Set password and sign in</Button>
    </form>
    <p class="mt-4 text-sm text-(--ui-text-muted)">
      <button type="button" class="text-(--ui-text-highlighted) underline-offset-4 hover:underline" @click="sent = false">Use another email</button>
    </p>
  </AuthLayout>
</template>
