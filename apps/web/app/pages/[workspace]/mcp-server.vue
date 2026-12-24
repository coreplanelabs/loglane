<script setup lang="ts">
import type { TableColumn } from "@nuxt/ui";
import { Button } from "~/components/ui/button";
import { Icon } from "~/components/ui/icon";
import { Input } from "~/components/ui/input";
import { Tabs, TabsList, TabsTrigger } from "~/components/ui/tabs";
import AgentSetup from "~/components/mcp/AgentSetup.vue";
import Timestamp from "~/components/Timestamp.vue";
import ViewTokenModal from "~/components/settings/ViewTokenModal.vue";
import { useCreateToken } from "~/composables/tokens/useTokens";
import { getApiError, type McpClient } from "~/utils/api-types";
import { BotIcon, CopyIcon, KeyIcon, LinkIcon, PlugIcon, PlusIcon, RefreshCwIcon } from "~/utils/icons";
import { READ_SCOPES } from "~/utils/workspaces";
import { LIST_TABLE_UI } from "~/utils/table-rows";
import { type SortingState, sortHeader } from "~/utils/table-sort";
const wp = useWorkspacePath();

definePageMeta({ layout: "app", middleware: ["auth"] });
useSeoMeta({ title: "MCP · Loglane" });

const route = useRoute();
const router = useRouter();
const { copy } = useClipboard();
const toast = useToast();

// Two concerns, two tabs: how to connect an agent, and the agents that have. The tab is in the URL.
const TABS = ["connect", "clients"] as const;
type Tab = (typeof TABS)[number];
const TAB_META: Record<Tab, { label: string; icon: string }> = { connect: { label: "Connect", icon: PlugIcon }, clients: { label: "Connected clients", icon: BotIcon } };
const tab = computed<Tab>({
  get: () => (route.query.tab === "clients" ? "clients" : "connect"),
  set: (value) => void router.replace({ query: { ...route.query, tab: value === "connect" ? undefined : value } }),
});

// The MCP endpoint is served by this app's own host: the web worker forwards /mcp to the api worker.
const origin = ref("https://<your-loglane-host>");
onMounted(() => (origin.value = window.location.origin));
const mcpUrl = computed(() => `${origin.value}/mcp`);

async function copyText(text: string, title: string) {
  await copy(text);
  toast.add({ title });
}

// Each agent gets its own key, created here, so it shows (and can be revoked) on its own.
const { createToken, loading: creating } = useCreateToken("api");
const createOpen = ref(false);
const keyName = ref("");
// What the agent may change follows the key's scopes: read-only unless the person picks otherwise.
const canWrite = ref(false);
const created = ref<{ name: string; secret: string } | null>(null);
const createdOpen = computed({
  get: () => created.value !== null,
  set: (open: boolean) => {
    if (!open) created.value = null;
  },
});
function openCreate() {
  keyName.value = "";
  canWrite.value = false;
  createOpen.value = true;
}
async function submitCreate() {
  const value = keyName.value.trim();
  if (!value) return;
  try {
    const result = await createToken(value, canWrite.value ? undefined : READ_SCOPES);
    createOpen.value = false;
    created.value = { name: result.token.name, secret: result.secret };
  } catch (err) {
    toast.add({ title: getApiError("Loglane could not create the API key.", err).message, color: "error" });
  }
}

// The agents that have connected, from what they sent with `initialize`.
const api = useApi();
const clients = ref<McpClient[] | null>(null);
const clientsError = ref<string | null>(null);
const loadingClients = ref(false);
async function loadClients() {
  loadingClients.value = true;
  try {
    clients.value = await api.mcpClients();
    clientsError.value = null;
  } catch (err) {
    clientsError.value = getApiError("Loglane could not load the connected clients.", err).message;
  } finally {
    loadingClients.value = false;
  }
}
onMounted(loadClients);

const AUTH_LABEL: Record<McpClient["auth"], string> = { "api-key": "API key", session: "User", access: "Cloudflare Access", password: "Password" };
const sorting = ref<SortingState>([]);
const columns: TableColumn<McpClient>[] = [
  {
    id: "client",
    header: sortHeader("Client"),
    accessorFn: (row) => row.clientName,
    cell: ({ row }) =>
      h("div", { class: "min-w-0" }, [
        h("p", { class: "truncate font-medium text-(--ui-text-highlighted)" }, row.original.clientName),
        row.original.clientVersion ? h("p", { class: "truncate font-mono text-xs text-(--ui-text-dimmed)" }, row.original.clientVersion) : null,
      ]),
  },
  {
    id: "auth",
    header: sortHeader("Connected with"),
    accessorFn: (row) => (row.auth === "api-key" ? (row.tokenName ?? "Deleted key") : row.email ? `${AUTH_LABEL[row.auth]} · ${row.email}` : AUTH_LABEL[row.auth]),
    cell: ({ row }) => {
      const client = row.original;
      if (client.auth !== "api-key") return h("span", { class: "text-(--ui-text-muted)" }, client.email ? `${AUTH_LABEL[client.auth]} · ${client.email}` : AUTH_LABEL[client.auth]);
      return h("span", { class: "inline-flex items-center gap-1.5" }, [
        h(resolveComponent("NuxtLink"), { to: wp("/settings/api-keys"), class: "hover:underline" }, () => client.tokenName ?? "Deleted key"),
        client.tokenRevoked ? h("span", { class: "text-xs text-(--ui-text-dimmed)" }, "revoked") : null,
      ]);
    },
  },
  {
    id: "sessions",
    header: sortHeader("Sessions", "right"),
    accessorFn: (row) => row.sessions,
    cell: ({ row }) => h("span", { class: "block text-right font-mono tabular-nums" }, String(row.original.sessions)),
  },
  {
    id: "calls",
    header: sortHeader("Tool calls", "right"),
    accessorFn: (row) => row.toolCalls,
    cell: ({ row }) => h("span", { class: "block text-right font-mono tabular-nums" }, String(row.original.toolCalls)),
  },
  {
    id: "tool",
    header: sortHeader("Last tool"),
    accessorFn: (row) => row.lastTool ?? undefined,
    sortUndefined: "last",
    cell: ({ row }) => h("span", { class: "font-mono text-xs text-(--ui-text-muted)" }, row.original.lastTool ?? "-"),
  },
  {
    id: "first",
    header: sortHeader("First seen"),
    accessorFn: (row) => row.firstSeenAt,
    cell: ({ row }) => h(Timestamp, { date: row.original.firstSeenAt, format: "relative", action: "First seen" }),
  },
  {
    id: "last",
    header: sortHeader("Last seen"),
    accessorFn: (row) => row.lastSeenAt,
    cell: ({ row }) => h(Timestamp, { date: row.original.lastSeenAt, format: "relative", action: "Last seen" }),
  },
];
</script>

<template>
  <div class="flex min-h-0 flex-1 flex-col overflow-y-auto">
    <PageHeader title="MCP" description="Connect Claude, Cursor or another agent to your telemetry." bordered>
      <template #below>
        <Tabs v-model="tab">
          <TabsList>
            <TabsTrigger v-for="id in TABS" :key="id" :value="id">
              <Icon :icon="TAB_META[id].icon" />{{ TAB_META[id].label }}
              <span v-if="id === 'clients' && clients?.length" class="font-mono text-xs tabular-nums text-(--ui-text-muted)">{{ clients.length }}</span>
            </TabsTrigger>
          </TabsList>
        </Tabs>
      </template>
    </PageHeader>

    <!-- Connect: the endpoint, a key per agent, and the client configuration. -->
    <PanelStack v-if="tab === 'connect'">
      <Panel title="Endpoint" description="Streamable HTTP: every API operation as a tool, with code mode" :icon="LinkIcon">
        <div class="flex items-center gap-1 rounded-md border border-(--ui-border) bg-(--ui-bg-muted) py-1 pr-1 pl-3">
          <code class="min-w-0 flex-1 truncate font-mono text-[13px] text-(--ui-text)">{{ mcpUrl }}</code>
          <UTooltip text="Copy">
            <Button variant="ghost" size="icon-sm" aria-label="Copy the MCP URL" @click="copyText(mcpUrl, 'Copied the MCP URL')"><Icon :icon="CopyIcon" /></Button>
          </UTooltip>
        </div>
        <p class="mt-3 text-sm text-(--ui-text-muted)">
          Agents find tools with <code class="font-mono text-xs text-(--ui-text)">searchTools</code> and run them with <code class="font-mono text-xs text-(--ui-text)">runTool</code>, or chain them in code with
          <code class="font-mono text-xs text-(--ui-text)">runCode</code>, <code class="font-mono text-xs text-(--ui-text)">search</code> and <code class="font-mono text-xs text-(--ui-text)">execute</code>. An agent can change
          what its API key's scopes allow; with a read-only key it changes nothing.
        </p>
      </Panel>

      <Panel title="API key" description="The key your agent uses to connect to the MCP server" :icon="KeyIcon">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <p class="text-sm text-(--ui-text-muted)">Create an API key for the agent that will use the MCP server. It sends the key as <code class="font-mono text-xs text-(--ui-text)">Authorization: Bearer llk_…</code>, and the setup below comes filled in with it.</p>
          <div class="flex items-center gap-1.5">
            <Button variant="ghost" size="sm" :to="wp('/settings/api-keys')"><Icon :icon="KeyIcon" />Manage keys</Button>
            <Button variant="secondary" size="sm" @click="openCreate"><Icon :icon="PlusIcon" />Create an API key</Button>
          </div>
        </div>
      </Panel>

      <Panel title="Set up your agent" description="Paste a prompt, or add the server to your agent's configuration" :icon="BotIcon">
        <AgentSetup :url="mcpUrl" />
      </Panel>
    </PanelStack>

    <!-- Connected clients: every agent that has said hello, most recent first. -->
    <template v-else>
      <div class="flex h-11 shrink-0 items-center justify-between gap-3 px-3 sm:px-6">
        <p class="text-xs text-(--ui-text-muted)">
          <template v-if="clients">{{ clients.length }} {{ clients.length === 1 ? "client" : "clients" }}</template>
        </p>
        <UTooltip text="Refresh">
          <Button variant="ghost" size="icon-xs" aria-label="Refresh" :loading="loadingClients" @click="loadClients"><Icon :icon="RefreshCwIcon" /></Button>
        </UTooltip>
      </div>
      <p v-if="clientsError" class="border-y border-(--ui-border) bg-(--ui-error)/5 px-3 py-3 text-sm text-(--ui-error) sm:px-6">{{ clientsError }}</p>
      <div v-else-if="clients && clients.length === 0" class="flex min-h-[50vh] flex-col items-center justify-center gap-3 border-y border-(--ui-border) px-4 py-16 text-center">
        <Icon :icon="BotIcon" class="size-6 text-(--ui-text-dimmed)" />
        <p class="text-sm font-medium text-(--ui-text-highlighted)">No agent has connected yet</p>
        <p class="max-w-sm text-sm text-(--ui-text-muted)">An agent shows here once it connects to the MCP endpoint, with the key it used and the tools it calls.</p>
        <Button variant="secondary" size="sm" @click="tab = 'connect'"><Icon :icon="PlugIcon" />Connect an agent</Button>
      </div>
      <UTable v-else v-model:sorting="sorting" :data="clients ?? []" :columns="columns" :loading="!clients" :get-row-id="(client: McpClient) => client.id" :ui="LIST_TABLE_UI" class="border-t border-(--ui-border)" />
    </template>

    <UModal v-model:open="createOpen" title="Create an API key" description="For one agent. It opens the Loglane API, the CLI and the MCP endpoint, but cannot manage API keys.">
      <template #body>
        <form id="create-mcp-key" class="flex flex-col gap-5" @submit.prevent="submitCreate">
          <div class="flex flex-col gap-1.5">
            <label class="text-xs font-medium text-(--ui-text-muted)" for="mcp-key-name">Name</label>
            <Input id="mcp-key-name" v-model="keyName" maxlength="128" autofocus placeholder="claude-code" />
          </div>
          <div class="flex flex-col gap-1.5">
            <span class="text-xs font-medium text-(--ui-text-muted)">Access</span>
            <div class="inline-flex w-fit rounded-md p-0.5 shadow-hairline" role="radiogroup" aria-label="Access">
              <button
                v-for="option in [
                  { value: false, label: 'Read only' },
                  { value: true, label: 'Everything you can do' },
                ]"
                :key="String(option.value)"
                type="button"
                role="radio"
                :aria-checked="canWrite === option.value"
                class="inline-flex h-7 items-center rounded px-3 text-sm transition-colors"
                :class="canWrite === option.value ? 'bg-(--ui-bg-elevated) text-(--ui-text-highlighted)' : 'text-(--ui-text-muted) hover:text-(--ui-text)'"
                @click="canWrite = option.value"
              >
                {{ option.label }}
              </button>
            </div>
            <p class="text-xs text-(--ui-text-muted)">To pick exact scopes, create the key in <NuxtLink :to="wp('/settings/api-keys')" class="text-(--ui-text) underline underline-offset-2">Settings → API keys</NuxtLink>.</p>
          </div>
        </form>
      </template>
      <template #footer>
        <div class="flex w-full justify-end gap-2">
          <Button variant="secondary" @click="createOpen = false">Cancel</Button>
          <Button type="submit" form="create-mcp-key" :loading="creating" :disabled="!keyName.trim()">Create</Button>
        </div>
      </template>
    </UModal>

    <ViewTokenModal v-if="created" v-model:open="createdOpen" kind="api" :name="created.name" :secret="created.secret">
      <AgentSetup :url="mcpUrl" :api-key="created.secret" />
    </ViewTokenModal>
  </div>
</template>
