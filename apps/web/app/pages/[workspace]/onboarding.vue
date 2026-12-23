<script setup lang="ts">
import { Logo } from "@loglane/logos";
import { Button } from "~/components/ui/button";
import SendDataStatus from "~/components/telemetry/SendDataStatus.vue";
import SendDataSteps from "~/components/telemetry/SendDataSteps.vue";
import { useSendDataSession } from "~/composables/telemetry/useSendDataSession";
const wp = useWorkspacePath();

definePageMeta({ layout: false, middleware: ["auth"] });
useSeoMeta({ title: "Send your first events · Loglane" });

// Skipping or finishing opens Explorer, which must not send the person back here.
useState("onboarding-seen", () => false).value = true;

const received = ref(false);
const active = ref(false);
onMounted(() => {
  active.value = true;
});

// The first-run screen: it creates an ingest token, fills the snippets with it, and waits for the first event.
const session = useSendDataSession({
  active,
  onReceived: () => {
    received.value = true;
  },
});

const finish = () => navigateTo(wp(session.testTraceLink ?? "/explore"));
</script>

<template>
  <div class="flex min-h-dvh flex-col bg-(--ui-bg)">
    <header class="flex h-14 shrink-0 items-center justify-between border-b border-(--ui-border) px-3 sm:px-6">
      <div class="flex items-center gap-2.5">
        <LoglaneLogo class="h-5" />
      </div>
      <div class="flex items-center gap-2">
        <ThemeSwitch />
        <Button variant="ghost" size="sm" as-child><NuxtLink :to="wp('/explore')">Skip for now</NuxtLink></Button>
      </div>
    </header>
    <main class="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-6 px-6 pt-8 pb-16">
      <div class="space-y-2">
        <span class="flex size-9 items-center justify-center rounded-lg bg-(--ui-bg-elevated) shadow-hairline"><Logo name="Opentelemetry" class="size-5" /></span>
        <h1 class="text-[26px] leading-tight font-medium tracking-tight">Send your first events</h1>
        <p class="max-w-xl text-sm text-(--ui-text-muted)">
          Loglane created an ingest token for you and filled it into every snippet below. Send traces, logs and metrics over OpenTelemetry, or plain JSON events, and query them in
          Explorer.
        </p>
      </div>
      <SendDataSteps :session="session" />
      <div class="flex flex-wrap items-center justify-between gap-3 border border-(--ui-border) p-3">
        <SendDataStatus :session="session" class="flex-1 basis-64" />
        <Button v-if="received" size="lg" @click="finish">Continue</Button>
        <Button v-else variant="ghost" size="lg" as-child><NuxtLink :to="wp('/explore')">Skip for now</NuxtLink></Button>
      </div>
    </main>
  </div>
</template>
