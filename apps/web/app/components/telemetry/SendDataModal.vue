<script setup lang="ts">
import { Button } from "~/components/ui/button";
import { Icon } from "~/components/ui/icon";
import { BookOpen01Icon } from "~/utils/icons";
import SendDataStatus from "~/components/telemetry/SendDataStatus.vue";
import SendDataSteps from "~/components/telemetry/SendDataSteps.vue";
import { useSendDataSession } from "~/composables/telemetry/useSendDataSession";
import type { Arrival } from "~/utils/telemetry/send-data";
import { useSettings } from "~/composables/useSettings";

const { settings } = useSettings();
const description = computed(() => {
  const days = settings.value?.retention.days;
  return `${days ? `Loglane keeps your events for ${days} days on your own Cloudflare account. ` : ""}Query them in Explorer, or from an agent through the MCP endpoint.`;
});

const open = defineModel<boolean>("open", { default: false });
const emit = defineEmits<{ received: [arrivals: Arrival[]] }>();

const session = useSendDataSession({
  active: open,
  onReceived: (arrivals) => emit("received", arrivals),
});
</script>

<template>
  <UModal
    v-model:open="open"
    title="Send data"
    :description="description"
    :ui="{ content: 'sm:max-w-3xl' }"
  >
    <template #body>
      <SendDataSteps :session="session" />
    </template>
    <template #footer>
      <div class="flex w-full flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <SendDataStatus :session="session" class="flex-1 basis-64" @leave="open = false" />
        <div class="flex shrink-0 items-center gap-1.5">
          <Button variant="ghost" size="sm" as-child>
            <a href="https://github.com/coreplanelabs/loglane#send-data" target="_blank" rel="noopener noreferrer"><Icon :icon="BookOpen01Icon" />Read the docs</a>
          </Button>
          <Button variant="secondary" @click="open = false">Done</Button>
        </div>
      </div>
    </template>
  </UModal>
</template>
