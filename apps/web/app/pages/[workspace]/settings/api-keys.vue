<script setup lang="ts">
import ApiKeyUsage from "~/components/settings/ApiKeyUsage.vue";
import TokensPage from "~/components/settings/TokensPage.vue";
const wp = useWorkspacePath();

definePageMeta({ layout: "app", middleware: ["auth"] });
useSeoMeta({ title: "API keys · Loglane" });
</script>

<template>
  <TokensPage
    kind="api"
    title="API keys"
    description="Bearer keys for scripts, the CLI and agents. Each acts as its owner in this workspace, within the scopes it was given."
  >
    <template #before>
      <div>
        <h2 class="text-sm font-semibold text-(--ui-text-highlighted)">Use an API key</h2>
        <p class="text-sm text-(--ui-text-muted)">
          Call the API with curl, sign the CLI in with <code class="font-mono text-xs">loglane login</code>, or connect an agent over
          <NuxtLink :to="wp('/mcp-server')" class="underline underline-offset-2">MCP</NuxtLink>.
        </p>
      </div>
      <ApiKeyUsage />
    </template>
    <template #created="{ secret }">
      <ApiKeyUsage :api-key="secret" />
    </template>
  </TokensPage>
</template>
