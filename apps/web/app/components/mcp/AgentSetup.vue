<script setup lang="ts">
import CodeSnippet from "~/components/CodeSnippet.vue";
import { agentPrompt, CODING_AGENTS, MCP_KEY_PLACEHOLDER } from "~/utils/mcp-agents";

// How to connect an agent: a prompt any agent can follow, or the setup for one agent, each a tab. With
// `apiKey` (a key just created) every snippet carries it; without, a placeholder stands in.
const props = withDefaults(defineProps<{ url: string; apiKey?: string; bordered?: boolean }>(), { apiKey: undefined, bordered: true });

const selected = ref("prompt");
const tabs = [{ id: "prompt", name: "Prompt" }, ...CODING_AGENTS];
const agent = computed(() => CODING_AGENTS.find((item) => item.id === selected.value));
const key = computed(() => props.apiKey ?? MCP_KEY_PLACEHOLDER);
</script>

<template>
  <div class="overflow-hidden" :class="bordered && 'rounded-md border border-(--ui-border)'">
    <div class="flex overflow-x-auto border-b border-(--ui-border) bg-(--ui-bg-elevated)/50" role="tablist" aria-label="Agent">
      <button
        v-for="item in tabs"
        :key="item.id"
        type="button"
        role="tab"
        :aria-selected="selected === item.id"
        :class="[
          '-mb-px flex shrink-0 items-center gap-2 border-b-2 px-4 py-2.5 text-sm transition-colors',
          selected === item.id ? 'border-(--ui-text-highlighted) bg-(--ui-bg) text-(--ui-text-highlighted)' : 'border-transparent text-(--ui-text-muted) hover:text-(--ui-text-highlighted)',
        ]"
        @click="selected = item.id"
      >
        <template v-if="'logo' in item">
          <template v-if="item.lightLogo">
            <img :src="item.logo" alt="" class="hidden size-4 dark:block" />
            <img :src="item.lightLogo" alt="" class="block size-4 dark:hidden" />
          </template>
          <img v-else :src="item.logo" alt="" class="size-4" />
        </template>
        {{ item.name }}
      </button>
    </div>
    <div class="p-4">
      <template v-if="agent">
        <CodeSnippet :label="agent.file" :code="agent.snippet(url, key)" />
        <p class="mt-3 text-sm text-(--ui-text-muted)">
          <template v-if="!apiKey">Replace <code class="font-mono text-xs text-(--ui-text)">{{ MCP_KEY_PLACEHOLDER }}</code> with an API key, then ask</template>
          <template v-else>After setup, ask</template>
          “Which service had the most errors in the last hour?”
        </p>
      </template>
      <template v-else>
        <CodeSnippet :code="agentPrompt(url, key)" wrap :lines="5" />
        <p class="mt-3 text-sm text-(--ui-text-muted)">Paste the prompt into your coding agent.</p>
      </template>
    </div>
  </div>
</template>
