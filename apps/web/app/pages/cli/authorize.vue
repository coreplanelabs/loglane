<script setup lang="ts">
import { Button } from "~/components/ui/button";
import { Icon } from "~/components/ui/icon";
import { Input } from "~/components/ui/input";
import { type CliSession, useCliSessionsApi } from "~/composables/api/cli-sessions";
import { useWorkspaces, WORKSPACE_COOKIE } from "~/composables/useWorkspace";
import { getApiError } from "~/utils/api-types";
import { AlertCircleIcon, CheckIcon, XIcon } from "~/utils/icons";

// The browser half of `loglane login`. The auth middleware sends a signed-out person to /login and back
// here with the code intact. Approving lets the waiting CLI collect a new API key, once.
definePageMeta({ layout: false, middleware: ["auth"] });
useSeoMeta({ title: "Sign in the CLI · Loglane", robots: "noindex, nofollow" });

const route = useRoute();
const router = useRouter();
const api = useCliSessionsApi();

const code = computed(() => (typeof route.query.code === "string" ? route.query.code.trim() : ""));
const typed = ref("");
const session = ref<CliSession | null>(null);
const loading = ref(false);
const error = ref<string | null>(null);
const keyName = ref("");
const deciding = ref<"approve" | "deny" | null>(null);
// What this page did, so the success state does not depend on re-reading the session.
const outcome = ref<"approved" | "denied" | null>(null);

// The key is made in one workspace: the last one this browser opened, unless the person picks another.
const { workspaces, load: loadWorkspaces } = useWorkspaces();
const lastWorkspaceId = useCookie<string | null>(WORKSPACE_COOKIE);
const workspaceId = ref<string | undefined>(undefined);
const workspaceItems = computed(() => (workspaces.value ?? []).map((workspace) => ({ label: workspace.name, value: workspace.id })));
onMounted(async () => {
  const list = await loadWorkspaces().catch(() => []);
  workspaceId.value = (list.find((workspace) => workspace.id === lastWorkspaceId.value) ?? list[0])?.id;
});

async function load() {
  session.value = null;
  error.value = null;
  outcome.value = null;
  if (!code.value) return;
  loading.value = true;
  try {
    session.value = await api.get(code.value);
    keyName.value = `CLI (${session.value.clientName})`;
  } catch (err) {
    error.value = getApiError("Loglane could not find this login.", err).message;
  } finally {
    loading.value = false;
  }
}

function lookUp() {
  const value = typed.value.trim();
  if (value) router.replace({ query: { code: value } });
}

async function decide(action: "approve" | "deny") {
  if (!session.value) return;
  if (action === "approve" && !workspaceId.value) return;
  deciding.value = action;
  error.value = null;
  try {
    if (action === "approve") await api.approve(session.value.userCode, workspaceId.value as string, keyName.value.trim() || undefined);
    else await api.deny(session.value.userCode);
    outcome.value = action === "approve" ? "approved" : "denied";
  } catch (err) {
    error.value = getApiError(`Loglane could not ${action} this login.`, err).message;
  } finally {
    deciding.value = null;
  }
}

watch(code, load, { immediate: true });

const state = computed(() => outcome.value ?? session.value?.status ?? null);
</script>

<template>
  <div class="flex min-h-dvh flex-col bg-(--ui-bg)">
    <header class="flex h-14 items-center justify-between px-3 sm:px-6">
      <NuxtLink to="/" class="flex items-center gap-2.5">
        <LoglaneLogo class="h-5" />
      </NuxtLink>
      <ThemeSwitch />
    </header>
    <div class="flex flex-1 items-center justify-center px-6 pb-24">
      <div class="w-full max-w-sm space-y-5">
        <form v-if="!code" class="space-y-4" @submit.prevent="lookUp">
          <div class="space-y-1">
            <h1 class="text-[26px] leading-tight font-medium tracking-tight">Sign in the CLI</h1>
            <p class="text-sm text-(--ui-text-muted)">Enter the code <code class="font-mono text-xs">loglane login</code> shows in your terminal.</p>
          </div>
          <Input v-model="typed" autofocus placeholder="BCDF-GHJK" class="font-mono tracking-widest uppercase" maxlength="12" />
          <Button type="submit" class="w-full" :disabled="!typed.trim()">Continue</Button>
        </form>

        <div v-else-if="loading" class="space-y-5" aria-busy="true" aria-label="Looking up this login">
          <div class="space-y-2"><USkeleton class="h-8 w-48" /><USkeleton class="h-4 w-full" /></div>
          <USkeleton class="h-14 w-full" />
          <USkeleton class="h-9 w-full" />
        </div>

        <div v-else-if="state === 'approved'" class="space-y-2">
          <div class="flex size-10 items-center justify-center rounded-full bg-(--ui-success)/10"><Icon :icon="CheckIcon" class="size-5 text-(--ui-success)" /></div>
          <h1 class="text-[26px] leading-tight font-medium tracking-tight">The CLI is signed in</h1>
          <p class="text-sm text-(--ui-text-muted)">You can close this tab and return to your terminal.</p>
        </div>

        <div v-else-if="state === 'denied'" class="space-y-2">
          <div class="flex size-10 items-center justify-center rounded-full bg-(--ui-bg-elevated)"><Icon :icon="XIcon" class="size-5 text-(--ui-text-muted)" /></div>
          <h1 class="text-[26px] leading-tight font-medium tracking-tight">Login denied</h1>
          <p class="text-sm text-(--ui-text-muted)">The CLI did not get a key. You can close this tab.</p>
        </div>

        <div v-else-if="state === 'expired'" class="space-y-2">
          <h1 class="text-[26px] leading-tight font-medium tracking-tight">This login has expired</h1>
          <p class="text-sm text-(--ui-text-muted)">Codes last 10 minutes. Run <code class="font-mono text-xs">loglane login</code> again for a new one.</p>
        </div>

        <div v-else-if="session" class="space-y-5">
          <div class="space-y-1">
            <h1 class="text-[26px] leading-tight font-medium tracking-tight">Sign in the CLI?</h1>
            <p class="text-sm text-(--ui-text-muted)">
              <span class="font-medium text-(--ui-text)">{{ session.clientName }}</span> asked for an API key
              <Timestamp :date="session.createdAt" format="relative" action="Requested" />. Check that this code matches your terminal.
            </p>
          </div>
          <div class="rounded-lg bg-(--ui-bg-muted) px-4 py-3 text-center font-mono text-2xl font-semibold tracking-[0.2em] text-(--ui-text-highlighted)">{{ session.userCode }}</div>
          <div class="space-y-1.5">
            <label class="text-xs font-medium text-(--ui-text-muted)" for="key-workspace">Workspace</label>
            <USelect id="key-workspace" v-model="workspaceId" :items="workspaceItems" :loading="!workspaces" class="w-full" />
          </div>
          <div class="space-y-1.5">
            <label class="text-xs font-medium text-(--ui-text-muted)" for="key-name">Key name</label>
            <Input id="key-name" v-model="keyName" maxlength="128" />
            <p class="text-xs text-(--ui-text-dimmed)">The key can do what you can in this workspace, except manage API keys. Revoke it any time under Settings, API keys.</p>
          </div>
          <div class="flex gap-2">
            <Button variant="secondary" class="flex-1" :loading="deciding === 'deny'" :disabled="deciding !== null" @click="decide('deny')">Deny</Button>
            <Button class="flex-1" :loading="deciding === 'approve'" :disabled="deciding !== null || !workspaceId" @click="decide('approve')">Approve</Button>
          </div>
        </div>

        <div v-if="error" class="space-y-3">
          <p class="flex items-start gap-2 rounded-lg bg-(--ui-error)/10 p-3 text-sm text-(--ui-error)"><Icon :icon="AlertCircleIcon" class="mt-0.5 size-4 shrink-0" />{{ error }}</p>
          <Button v-if="!session" variant="secondary" size="sm" @click="router.replace({ query: {} })">Enter a code</Button>
        </div>
      </div>
    </div>
  </div>
</template>
