<script setup lang="ts">
import { Button } from "~/components/ui/button";
import { Icon } from "~/components/ui/icon";
import { Tabs, TabsList, TabsTrigger } from "~/components/ui/tabs";
import ShikiHighlighter from "~/components/ShikiHighlighter.vue";
import { CopyIcon, SquareSlashIcon, TerminalIcon } from "~/utils/icons";

// How to use an API key: with curl, with the CLI, and from an MCP client. Shown with a placeholder on
// the API keys page and with the real key right after one is created.
const props = withDefaults(defineProps<{ apiKey?: string }>(), { apiKey: "llk_..." });

const colorMode = useColorMode();
const theme = computed(() => (colorMode.value === "dark" ? "min-dark" : "min-light"));
const { copy } = useClipboard();
const toast = useToast();

// The API and MCP are served from this app's own host: the web worker forwards /api and /mcp.
const origin = ref("https://<your-loglane-host>");
onMounted(() => (origin.value = window.location.origin));
// Workspace routes name the workspace in the path.
const { id: workspaceId } = useWorkspace();

type Tab = "curl" | "cli" | "mcp";
const tab = ref<Tab>("curl");
const TABS: Array<{ value: Tab; label: string; icon: string }> = [
  { value: "curl", label: "curl", icon: TerminalIcon },
  { value: "cli", label: "CLI", icon: SquareSlashIcon },
  { value: "mcp", label: "MCP", icon: "i-lucide-plug" },
];

const snippet = computed(() => {
  if (tab.value === "curl")
    return { language: "bash", code: `curl ${origin.value}/api/v1/queries/${workspaceId.value ?? "<workspace-id>"} \\\n  -H "Authorization: Bearer ${props.apiKey}"` };
  if (tab.value === "cli")
    return {
      language: "bash",
      code: `# On your machine: approve in the browser, the CLI saves a key of its own\nloglane login\n\n# In CI or scripts: use this key\nexport LOGLANE_API_KEY=${props.apiKey}`,
    };
  return {
    language: "json",
    code: JSON.stringify({ mcpServers: { loglane: { url: `${origin.value}/mcp`, headers: { Authorization: `Bearer ${props.apiKey}` } } } }, null, 2),
  };
});

async function copySnippet() {
  await copy(snippet.value.code);
  toast.add({ title: "Copied the snippet" });
}
</script>

<template>
  <div class="space-y-1.5">
    <div class="flex items-center justify-between gap-2">
      <Tabs v-model="tab">
        <TabsList>
          <TabsTrigger v-for="item in TABS" :key="item.value" :value="item.value"><Icon :icon="item.icon" />{{ item.label }}</TabsTrigger>
        </TabsList>
      </Tabs>
      <Button variant="ghost" size="icon-xs" aria-label="Copy" @click="copySnippet"><Icon :icon="CopyIcon" /></Button>
    </div>
    <div class="overflow-x-auto rounded-lg bg-(--ui-bg-muted) px-3 py-2 text-xs leading-5">
      <ShikiHighlighter :code="snippet.code" :language="snippet.language" :theme="theme" />
    </div>
  </div>
</template>
