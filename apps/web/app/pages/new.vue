<script setup lang="ts">
import WorkspaceVisual from "~/components/auth/WorkspaceVisual.vue";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { useWorkspacesApi } from "~/composables/useApi";
import { useSession } from "~/composables/useSession";
import { useWorkspaces } from "~/composables/useWorkspace";
import { getApiError } from "~/utils/api-types";
import { slugFromName, slugProblem } from "~/utils/workspaces";

// A new workspace: its name, and the slug its URLs start with. The slug follows the name until the person
// edits it.
definePageMeta({ layout: false, middleware: ["auth"] });
useSeoMeta({ title: "New workspace · Loglane", robots: "noindex, nofollow" });

const api = useWorkspacesApi();
const { workspaces, load, upsert } = useWorkspaces();
onMounted(() => void load().catch(() => null));

const { session, logout } = useSession();
const firstName = computed(() => session.value?.user?.name?.trim().split(/\s+/)[0] ?? "");
const title = computed(() => {
  if (workspaces.value?.length) return "Create a workspace";
  return firstName.value ? `Welcome, ${firstName.value}.` : "Create your workspace";
});

const name = ref("");
const slug = ref("");
const slugEdited = ref(false);
const submitting = ref(false);
const error = ref<string | null>(null);
const slugError = ref<string | null>(null);

watch(name, (value) => {
  if (!slugEdited.value) slug.value = slugFromName(value);
});
function editSlug(value: string | number | undefined) {
  slugEdited.value = true;
  slug.value = String(value ?? "")
    .toLowerCase()
    .replace(/\s+/g, "-");
  slugError.value = null;
}

const origin = ref("");
onMounted(() => (origin.value = window.location.host));
const problem = computed(() => (slug.value ? slugProblem(slug.value) : null));
const canSubmit = computed(() => name.value.trim().length >= 4 && !!slug.value && !problem.value);

async function submit() {
  if (!canSubmit.value) return;
  submitting.value = true;
  error.value = null;
  slugError.value = null;
  try {
    const created = await api.create({ name: name.value.trim(), slug: slug.value });
    upsert(created);
    await navigateTo(`/${created.slug}`);
  } catch (err) {
    const failure = getApiError("Loglane could not create the workspace.", err);
    if (failure.status === 409) slugError.value = "This slug is taken. Choose another.";
    else error.value = failure.message;
  } finally {
    submitting.value = false;
  }
}
</script>

<template>
  <div class="flex min-h-dvh bg-(--ui-bg) text-(--ui-text)">
    <div class="flex w-full min-w-0 flex-col lg:w-1/2">
      <header class="flex shrink-0 items-center justify-between gap-3 px-6 py-5 sm:px-10">
        <NuxtLink to="/" class="inline-flex"><LoglaneLogo class="h-5" /></NuxtLink>
        <div v-if="session?.user" class="flex min-w-0 items-center gap-3 text-xs">
          <span class="hidden truncate text-(--ui-text-dimmed) sm:inline">{{ session.user.email }}</span>
          <button type="button" class="shrink-0 text-(--ui-text-highlighted) underline-offset-4 hover:underline" @click="logout()">Sign out</button>
        </div>
      </header>

      <main class="flex flex-1 justify-center px-6 py-10 sm:px-10">
        <div class="w-full max-w-md">
          <div class="mb-8 space-y-2">
            <h1 class="text-[28px] leading-tight font-medium tracking-tight">{{ title }}</h1>
            <p class="text-[15px] leading-relaxed text-(--ui-text-muted)">A workspace is where you, your team and your agents query telemetry, build dashboards and set alerts.</p>
          </div>

          <form class="space-y-4" @submit.prevent="submit">
            <label class="flex flex-col gap-1.5 text-xs font-medium text-(--ui-text-muted)">
              Workspace name
              <Input v-model="name" maxlength="128" required autofocus placeholder="Acme" />
            </label>
            <label class="flex flex-col gap-1.5 text-xs font-medium text-(--ui-text-muted)">
              Workspace URL
              <div
                class="flex h-9 items-stretch overflow-hidden rounded-lg bg-background shadow-hairline shadow-xs transition-[box-shadow] [--pl-shadow-border:inset_0_0_0_1px_var(--border)] focus-within:ring-3 focus-within:ring-foreground/6 focus-within:[--pl-shadow-border:inset_0_0_0_1px_var(--input)] hover:[--pl-shadow-border:inset_0_0_0_1px_var(--input)]"
              >
                <span class="m-px flex shrink-0 items-center rounded-l-[7px] border-r border-(--ui-border) bg-(--ui-bg-elevated) px-3 text-sm font-normal text-(--ui-text-dimmed)">{{ origin || "loglane" }}/</span>
                <Input
                  :model-value="slug"
                  variant="ghost"
                  class="px-3 text-sm font-normal"
                  maxlength="64"
                  required
                  spellcheck="false"
                  autocomplete="off"
                  aria-label="Workspace URL"
                  @update:model-value="editSlug"
                />
              </div>
              <span v-if="slugError || problem" class="font-normal text-(--ui-error)">{{ slugError ?? problem }}</span>
            </label>
            <p v-if="error" class="text-sm text-(--ui-error)" role="alert">{{ error }}</p>
            <div class="flex items-center justify-end gap-2 pt-3">
              <Button v-if="workspaces?.length" type="button" variant="ghost" size="lg" @click="$router.back()">Cancel</Button>
              <Button type="submit" size="lg" :loading="submitting" :disabled="!canSubmit">Create workspace</Button>
            </div>
          </form>
        </div>
      </main>
    </div>

    <div class="relative hidden w-1/2 overflow-hidden border-l border-(--ui-border)/60 bg-(--ui-bg-elevated)/40 lg:block">
      <WorkspaceVisual />
    </div>
  </div>
</template>
