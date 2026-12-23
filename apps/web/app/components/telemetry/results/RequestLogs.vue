<script setup lang="ts">
import { zoneLabel } from "~/utils/timezone";
import { Button } from "~/components/ui/button";
import { Icon } from "~/components/ui/icon";
import { ArrowDown01Icon, ArrowRight01Icon, TextAlignLeftIcon } from "~/utils/icons";
import EventSummary from "./EventSummary.vue";
import JsonObject from "~/components/JsonObject.vue";
import { eventDocument, type TelemetryEvent } from "~/utils/telemetry/results";
import { useFrozenTraces, useReadOnly } from "~/composables/useReadOnly";
import { useTracePanel } from "~/composables/useTracePanel";
import { eventTraceRef, traceRefPath } from "~/utils/trace-panel";
const wp = useWorkspacePath();

defineProps<{ events: TelemetryEvent[] }>();

const open = ref(new Set<string>());

function toggle(id: string) {
  const next = new Set(open.value);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  open.value = next;
}

// "View trace" opens the event's trace in the app's trace panel, on the event's span; cmd or ctrl click opens
// the trace's page in a new tab.
const { onTraceLinkClick } = useTracePanel();
// A public snapshot has no trace panel or page to open.
const readOnly = useReadOnly();
// A snapshot opens the traces it froze in its own panel.
const frozen = useFrozenTraces();
</script>

<template>
  <div class="overflow-hidden border border-(--ui-border) text-xs">
    <div class="grid h-8 grid-cols-[1.5rem_11rem_minmax(0,1fr)] items-center gap-3 border-b border-(--ui-border) bg-(--ui-bg-header) px-3 text-(--ui-text-muted)">
      <span />
      <span>Timestamp ({{ zoneLabel() }})</span>
      <span>Summary</span>
    </div>
    <ul>
      <li v-for="event in events" :key="event.$metadata.id" class="border-b border-(--ui-border) last:border-b-0">
        <div
          role="button"
          tabindex="0"
          :aria-expanded="open.has(event.$metadata.id)"
          class="grid h-9 cursor-default grid-cols-[1.5rem_11rem_minmax(0,1fr)] items-center gap-3 px-3 hover:bg-(--ui-bg-hover)"
          @click="toggle(event.$metadata.id)"
          @keydown.enter="toggle(event.$metadata.id)"
        >
          <Icon :icon="open.has(event.$metadata.id) ? ArrowDown01Icon : ArrowRight01Icon" class="size-3.5 text-(--ui-text-muted)" />
          <Timestamp :date="event.timestamp" class="font-mono text-(--ui-text-muted)" />
          <EventSummary :event="event" />
        </div>
        <div v-if="open.has(event.$metadata.id)" class="px-3 pb-3">
          <JsonObject :data="eventDocument(event)">
            <template v-if="!readOnly && eventTraceRef(event)" #actions>
              <Button variant="ghost" size="sm" class="text-(--ui-text-muted) hover:text-(--ui-text)" as-child>
                <a :href="wp(traceRefPath(eventTraceRef(event)!))" @click="onTraceLinkClick($event, eventTraceRef(event)!)"><Icon :icon="TextAlignLeftIcon" />View trace</a>
              </Button>
            </template>
            <template v-else-if="readOnly && frozen && eventTraceRef(event) && frozen.can(eventTraceRef(event)!.traceId)" #actions>
              <Button variant="ghost" size="sm" class="text-(--ui-text-muted) hover:text-(--ui-text)" @click="frozen?.open(eventTraceRef(event)!.traceId)"><Icon :icon="TextAlignLeftIcon" />View trace</Button>
            </template>
          </JsonObject>
        </div>
      </li>
    </ul>
  </div>
</template>
