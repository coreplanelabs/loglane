<script setup lang="ts">
import TokensPage from "~/components/settings/TokensPage.vue";
import ShikiHighlighter from "~/components/ShikiHighlighter.vue";
import { useSettings } from "~/composables/useSettings";
import { otlpEndpoint, otlpHeaders } from "~/utils/telemetry/send-data";

definePageMeta({ layout: "app", middleware: ["auth"] });
useSeoMeta({ title: "Ingest tokens · Loglane" });

const { settings, load } = useSettings();
onMounted(() => load());
const colorMode = useColorMode();

const envSnippet = (secret: string) =>
  settings.value ? `OTEL_EXPORTER_OTLP_ENDPOINT=${otlpEndpoint(settings.value.endpoints)}\nOTEL_EXPORTER_OTLP_HEADERS=${otlpHeaders({ token: secret, dataset: "otel" })}` : "";
</script>

<template>
  <TokensPage kind="ingest" title="Ingest tokens" description="Tokens your services send telemetry with, in the x-loglane-token header.">
    <template #created="{ secret }">
      <div v-if="settings" class="space-y-1.5">
        <p class="text-xs font-medium text-(--ui-text-muted)">Point an OpenTelemetry SDK at Loglane with it</p>
        <div class="overflow-x-auto rounded-lg bg-(--ui-bg-muted) px-3 py-2 text-xs leading-5">
          <ShikiHighlighter :code="envSnippet(secret)" language="bash" :theme="colorMode.value === 'dark' ? 'min-dark' : 'min-light'" />
        </div>
      </div>
    </template>
  </TokensPage>
</template>
