<script setup lang="ts">
import { Button } from "~/components/ui/button";
import { Icon } from "~/components/ui/icon";
import { Tabs, TabsList, TabsTrigger } from "~/components/ui/tabs";
import ShikiHighlighter from "~/components/ShikiHighlighter.vue";
import { CopyIcon, GithubIcon, SquareSlashIcon, TerminalIcon } from "~/utils/icons";
import { markerCliSnippet, markerCurlSnippet, markerGithubActionsSnippet } from "~/utils/markers-types";
const wp = useWorkspacePath();

// How to send a marker from CI right after a deploy, one POST with an API key, in a modal the markers
// page opens from its header.
const open = defineModel<boolean>("open", { default: false });
const colorMode = useColorMode();
const theme = computed(() => (colorMode.value === "dark" ? "min-dark" : "min-light"));
const { copy } = useClipboard();
const toast = useToast();

// The API is served from this app's own host: the web worker forwards /api.
const origin = ref("https://<your-loglane-host>");
const { id } = useWorkspace();
const workspaceId = computed(() => id.value ?? "<workspace-id>");
onMounted(() => (origin.value = window.location.origin));

type Tab = "curl" | "github" | "cli";
const tab = ref<Tab>("curl");
const TABS: Array<{ value: Tab; label: string; icon: string }> = [
  { value: "curl", label: "curl", icon: TerminalIcon },
  { value: "github", label: "GitHub Actions", icon: GithubIcon },
  { value: "cli", label: "CLI", icon: SquareSlashIcon },
];
const snippet = computed(() => {
  if (tab.value === "github") return { language: "yaml", code: markerGithubActionsSnippet(origin.value, workspaceId.value) };
  return { language: "bash", code: tab.value === "cli" ? markerCliSnippet(origin.value) : markerCurlSnippet(origin.value, workspaceId.value) };
});

async function copySnippet() {
  await copy(snippet.value.code);
  toast.add({ title: "Copied the snippet" });
}
</script>

<template>
  <UModal v-model:open="open" title="Send markers from CI" description="Add a step after each deploy that creates a marker." :ui="{ content: 'sm:max-w-3xl' }">
    <template #body>
      <div class="flex flex-col gap-4">
        <p class="text-sm text-(--ui-text-muted)">
          The step needs an <NuxtLink :to="wp('/settings/api-keys')" class="underline">API key</NuxtLink>. Only <code class="font-mono text-xs">name</code> is required;
          <code class="font-mono text-xs">startTime</code> defaults to now, and <code class="font-mono text-xs">endTime</code> makes it a range. The release details fill a
          marker's Changes and Impact tabs; the CLI reads most of them from GitHub Actions, GitLab CI, CircleCI, Buildkite or Vercel.
        </p>
        <div class="space-y-1.5">
          <div class="flex items-center justify-between gap-2">
            <Tabs v-model="tab">
              <TabsList>
                <TabsTrigger v-for="item in TABS" :key="item.value" :value="item.value"><Icon :icon="item.icon" />{{ item.label }}</TabsTrigger>
              </TabsList>
            </Tabs>
            <Button variant="secondary" size="sm" @click="copySnippet"><Icon :icon="CopyIcon" />Copy</Button>
          </div>
          <div class="overflow-x-auto rounded-lg bg-(--ui-bg-muted) px-3 py-2 text-xs leading-5">
            <ShikiHighlighter :code="snippet.code" :language="snippet.language" :theme="theme" />
          </div>
        </div>
      </div>
    </template>
  </UModal>
</template>
