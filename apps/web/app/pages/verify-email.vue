<script setup lang="ts">
import AuthLayout from "~/components/auth/AuthLayout.vue";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { useApi } from "~/composables/useApi";
import { useAuthForm } from "~/composables/useAuthForm";

definePageMeta({ layout: false });
useSeoMeta({ title: "Check your email · Loglane", robots: "noindex, nofollow" });

const route = useRoute();
const api = useApi();
const { carried, finish, message } = useAuthForm();
const email = computed(() => (typeof route.query.email === "string" ? route.query.email : ""));
const code = ref("");
const submitting = ref(false);
const resending = ref(false);
const error = ref<string | null>(null);
const notice = ref<string | null>(route.query.resent ? "Verify your email address first. We sent you a new code." : null);

onMounted(() => {
  if (!email.value) void navigateTo({ path: "/login", query: carried.value }, { replace: true });
});

async function submit() {
  submitting.value = true;
  error.value = null;
  try {
    const result = await api.auth.verifyEmail({ email: email.value, code: code.value });
    await finish(result.landing);
  } catch (err) {
    error.value = message(err, "Loglane could not verify this code.");
  } finally {
    submitting.value = false;
  }
}

async function resend() {
  resending.value = true;
  error.value = null;
  try {
    await api.auth.resendCode(email.value);
    notice.value = "We sent you a new code.";
  } catch (err) {
    error.value = message(err, "Loglane could not send a new code.");
  } finally {
    resending.value = false;
  }
}

// Only digits, at most six: a pasted "123 456" becomes "123456".
watch(code, (value) => {
  const digits = value.replace(/\D/g, "").slice(0, 6);
  if (digits !== value) code.value = digits;
});
</script>

<template>
  <AuthLayout title="Check your email" description="code">
    <template #description>
      We sent a 6-digit code to <span class="text-(--ui-text-highlighted)">{{ email }}</span>. It expires in 15 minutes.
    </template>
    <form class="space-y-4" @submit.prevent="submit">
      <label class="flex flex-col gap-1.5 text-xs font-medium text-(--ui-text-muted)">
        Code
        <Input v-model="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="\d{6}" required autofocus class="font-mono tracking-[0.3em]" />
      </label>
      <p v-if="error" class="text-sm text-(--ui-error)" role="alert">{{ error }}</p>
      <p v-else-if="notice" class="text-sm text-(--ui-text-muted)" role="status">{{ notice }}</p>
      <Button type="submit" size="lg" class="w-full justify-center" :loading="submitting" :disabled="code.length !== 6">Verify email</Button>
    </form>
    <p class="mt-4 text-sm text-(--ui-text-muted)">
      Didn't get it?
      <button type="button" class="text-(--ui-text-highlighted) underline-offset-4 hover:underline disabled:opacity-50" :disabled="resending" @click="resend">Send a new code</button>
    </p>
  </AuthLayout>
</template>
