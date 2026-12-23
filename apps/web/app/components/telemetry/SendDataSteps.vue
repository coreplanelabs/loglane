<script setup lang="ts">
import { Button } from "~/components/ui/button";
import { Icon } from "~/components/ui/icon";
import { Tabs, TabsList, TabsTrigger } from "~/components/ui/tabs";
import { Logo } from "@loglane/logos";
import { ChevronDownIcon, ChevronUpIcon, CopyIcon } from "~/utils/icons";
import ShikiHighlighter from "~/components/ShikiHighlighter.vue";
import type { SendDataSession } from "~/composables/telemetry/useSendDataSession";
import { OTEL_SETUPS, promptPreview, type SendDataLanguage } from "~/utils/telemetry/send-data";
const wp = useWorkspacePath();

const props = defineProps<{ session: SendDataSession }>();
const session = props.session;
const colorMode = useColorMode();
const theme = computed(() => (colorMode.value === "dark" ? "min-dark" : "min-light"));

const CHOICES: Array<{ value: SendDataLanguage; label: string; prefix?: string; suffix?: string }> = [
  { value: "agent", prefix: "Coding ", label: "agent" },
  { value: "bash", label: "Demo", suffix: " data" },
  { value: "opentelemetry", label: "OpenTelemetry" },
  { value: "sentry", label: "Sentry", suffix: " SDK" },
];
// Claude Code, Cursor and Codex, from the logos the MCP page uses (Cursor has a dark and a light one).
const AGENT_LOGOS: Array<{ logo: string; lightLogo?: string }> = [
  { logo: "/agents/claude.svg" },
  { logo: "/agents/cursor.svg", lightLogo: "/agents/cursor-light.svg" },
  { logo: "/agents/codex.svg" },
];

// The prompt opens on its first lines, faded out over a "Show more" bar; the bar unfolds the rest in place.
const promptOpen = ref(false);
const promptTruncated = computed(() => promptPreview(session.snippet.code) !== session.snippet.code.trim());
const copyLabel = computed(() => ({ agent: "Prompt copied", bash: "Command copied", opentelemetry: "Code copied", sentry: "Code copied" })[session.choice]);
</script>

<template>
  <div class="flex min-w-0 flex-col gap-5">
    <div class="min-w-0 overflow-x-auto tabs-scroll">
      <Tabs v-model="session.choice">
        <TabsList aria-label="How to send data">
          <TabsTrigger v-for="choice in CHOICES" :key="choice.value" :value="choice.value">
            <span v-if="choice.value === 'agent'" class="flex items-center" aria-hidden="true">
              <span
                v-for="(agent, index) in AGENT_LOGOS"
                :key="agent.logo"
                class="flex size-5 items-center justify-center rounded-full bg-(--ui-bg-elevated) ring-2 ring-(--ui-bg-muted)"
                :class="index > 0 && '-ml-1.5'"
              >
                <template v-if="agent.lightLogo">
                  <img :src="agent.logo" alt="" class="hidden size-3 dark:block" />
                  <img :src="agent.lightLogo" alt="" class="block size-3 dark:hidden" />
                </template>
                <img v-else :src="agent.logo" alt="" class="size-3" />
              </span>
            </span>
            <Logo v-else-if="choice.value === 'bash'" name="Bash" class="size-4" />
            <Logo v-else-if="choice.value === 'sentry'" name="Sentry" class="size-4" />
            <Logo v-else name="Opentelemetry" class="size-4" />
            <span><span v-if="choice.prefix" class="hidden sm:inline">{{ choice.prefix }}</span><span :class="choice.prefix && 'max-sm:capitalize'">{{ choice.label }}</span><span v-if="choice.suffix" class="hidden sm:inline">{{ choice.suffix }}</span></span>
          </TabsTrigger>
        </TabsList>
      </Tabs>
    </div>

    <div class="min-w-0 rounded-xl bg-(--ui-bg-muted) p-1.5 shadow-hairline">
      <div class="flex min-h-9 flex-wrap items-center justify-between gap-2 py-1 pr-1 pl-2.5">
        <span class="min-w-0 flex-1 basis-48 text-sm text-(--ui-text)">{{ session.choice === "agent" ? "" : session.snippet.instruction }}</span>
        <div class="flex shrink-0 items-center gap-1.5">
          <Tabs v-if="session.choice === 'opentelemetry'" v-model="session.otelSetup">
            <TabsList>
              <TabsTrigger v-for="setup in OTEL_SETUPS" :key="setup.value" :value="setup.value">{{ setup.label }}</TabsTrigger>
            </TabsList>
          </Tabs>
          <Button v-if="session.choice === 'agent'" size="sm" :loading="!session.tokenReady" :disabled="!session.tokenReady" @click="session.copyCode(session.snippet.code, copyLabel)"><Icon :icon="CopyIcon" />Copy prompt</Button>
          <UTooltip v-else :text="session.tokenReady ? 'Copy' : 'Loglane is creating an ingest token'">
            <Button variant="ghost" size="icon-sm" aria-label="Copy" :disabled="!session.tokenReady" @click="session.copyCode(session.snippet.code, copyLabel)"><Icon :icon="CopyIcon" /></Button>
          </UTooltip>
        </div>
      </div>
      <div v-if="session.choice === 'agent'" class="mt-1 overflow-hidden rounded-lg bg-(--ui-bg) text-[0.8125rem] leading-5">
        <!-- Open, the prompt scrolls in its own box: the window keeps its size. -->
        <div class="relative px-4 py-3" :class="promptOpen && 'max-h-80 overflow-y-auto overscroll-contain'">
          <pre class="font-sans whitespace-pre-wrap text-(--ui-text)">{{ promptOpen || !promptTruncated ? session.snippet.code : promptPreview(session.snippet.code) }}</pre>
          <div v-if="promptTruncated && !promptOpen" class="pointer-events-none absolute inset-x-0 bottom-0 h-12 bg-linear-to-t from-(--ui-bg) to-transparent" />
        </div>
        <button
          v-if="promptTruncated"
          type="button"
          class="flex h-9 w-full items-center justify-center gap-1 border-t border-(--ui-border) text-xs text-(--ui-text-muted) hover:bg-(--ui-bg-elevated)/50 hover:text-(--ui-text)"
          :aria-expanded="promptOpen"
          @click="promptOpen = !promptOpen"
        >
          {{ promptOpen ? "Show less" : "Show more" }}
          <Icon :icon="promptOpen ? ChevronUpIcon : ChevronDownIcon" class="size-3.5" />
        </button>
      </div>
      <div v-else class="mt-1 h-64 overflow-auto rounded-lg bg-(--ui-bg) px-4 py-3 text-[0.8125rem] leading-5">
        <ShikiHighlighter :key="`${session.choice}:${session.otelSetup}`" :code="session.snippet.code" :language="session.snippet.highlight" :theme="theme" />
      </div>
    </div>

    <p v-if="session.tokenFailed" class="text-sm text-(--ui-text-muted)">
      Loglane could not create an ingest token. Create one in
      <NuxtLink :to="wp('/settings/tokens')" class="text-(--ui-text) underline">Ingest tokens</NuxtLink>, then paste it in place of the placeholder.
    </p>

  </div>
</template>
