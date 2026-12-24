<script setup lang="ts">
import StatusText from "~/components/StatusText.vue";
import { type Destination, formatValue, type Incident, type IncidentEvent, incidentStatusMeta, SEVERITY_META } from "~/utils/alerts-types";
import { ActivityIcon, BellIcon, CircleCheckIcon, CircleIcon, Clock01Icon, HeartPulseIcon, HistoryIcon, SirenIcon, UserIcon } from "~/utils/icons";

// The body of an incident: its facts as a grid of cells, then its timeline. The incident page shows it
// under its header; the incident panel (opened from a list of incidents) shows it under the panel's.
// `incident` null draws the skeleton. `cols` is the grid's width: 4 on the page, 2 in the narrower panel.
const props = withDefaults(
  defineProps<{ incident: Incident | null; events: IncidentEvent[]; destinations: Map<string, Destination>; sourceDeleted: boolean; sourceLink: string | null; cols?: 2 | 4 }>(),
  { cols: 4 },
);

const EVENT_LABELS: Record<IncidentEvent["kind"], string> = {
  opened: "Opened",
  notified: "Notified",
  acknowledged: "Acknowledged",
  resolved: "Resolved",
  renotified: "Reminder sent",
};

function eventIcon(event: IncidentEvent): { icon: string; class: string } {
  if (event.kind === "opened") return { icon: "i-lucide-bell-ring", class: "text-(--ui-error)" };
  if (event.kind === "resolved") return { icon: "i-lucide-circle-check", class: "text-(--ui-success)" };
  if (event.kind === "acknowledged") return { icon: "i-lucide-eye", class: "text-(--ui-warning)" };
  if (event.kind === "notified") return event.ok ? { icon: "i-lucide-send", class: "text-(--ui-text-muted)" } : { icon: "i-lucide-circle-x", class: "text-(--ui-error)" };
  return { icon: "i-lucide-repeat", class: "text-(--ui-text-muted)" };
}

function eventTitle(event: IncidentEvent): string {
  if (event.kind === "notified") {
    const name = event.destinationId ? props.destinations.get(event.destinationId)?.name : null;
    return `${event.ok ? "Notified" : "Could not notify"}${name ? ` ${name}` : ""}`;
  }
  return `${EVENT_LABELS[event.kind]}${event.actor ? ` by ${event.actor}` : ""}`;
}
</script>

<template>
  <div v-if="!incident" class="flex flex-col">
    <div class="grid border-b border-(--ui-border)" :class="cols === 2 ? 'grid-cols-2' : 'grid-cols-2 sm:grid-cols-4'">
      <div v-for="n in 4" :key="n" class="flex flex-col gap-2 border-r border-b border-(--ui-border) px-3 py-4 sm:px-6"><USkeleton class="h-3 w-16" /><USkeleton class="h-4 w-24" /></div>
    </div>
    <div class="flex flex-col gap-3 px-3 py-4 sm:px-6"><USkeleton v-for="n in 3" :key="n" class="h-10 w-full" /></div>
  </div>
  <template v-else>
    <PanelGrid :cols="cols" :grid-class="cols === 2 ? 'grid-cols-2' : undefined">
      <Panel>
        <dl class="flex flex-col gap-1">
          <dt class="text-xs text-(--ui-text-muted)"><MetaItem :icon="CircleIcon">Status</MetaItem></dt>
          <dd><StatusText :meta="incidentStatusMeta(incident)" size="sm" /></dd>
        </dl>
      </Panel>
      <Panel>
        <dl class="flex flex-col gap-1">
          <dt class="text-xs text-(--ui-text-muted)"><MetaItem :icon="SirenIcon">Severity</MetaItem></dt>
          <dd><StatusText :meta="SEVERITY_META[incident.severity]" size="sm" /></dd>
        </dl>
      </Panel>
      <Panel v-if="incident.sourceKind === 'rule'">
        <dl class="flex flex-col gap-1">
          <dt class="text-xs text-(--ui-text-muted)"><MetaItem :icon="ActivityIcon">Last value</MetaItem></dt>
          <dd class="font-mono text-sm text-(--ui-text-highlighted) tabular-nums">
            {{ formatValue(incident.lastValue) }}<span v-if="incident.threshold !== null" class="text-(--ui-text-muted)"> / threshold {{ formatValue(incident.threshold) }}</span>
          </dd>
        </dl>
      </Panel>
      <Panel>
        <dl class="flex flex-col gap-1">
          <dt class="text-xs text-(--ui-text-muted)"><MetaItem :icon="incident.sourceKind === 'rule' ? BellIcon : HeartPulseIcon">Source</MetaItem></dt>
          <dd class="text-sm">
            <NuxtLink v-if="sourceLink" :to="sourceLink" class="text-(--ui-text-highlighted) underline underline-offset-2">
              {{ incident.sourceKind === "rule" ? "Open the rule" : "Open heartbeats" }}
            </NuxtLink>
            <span v-else-if="sourceDeleted" class="text-(--ui-text-muted)">The rule was deleted</span>
          </dd>
        </dl>
      </Panel>
      <Panel>
        <dl class="flex flex-col gap-1">
          <dt class="text-xs text-(--ui-text-muted)"><MetaItem :icon="Clock01Icon">Opened</MetaItem></dt>
          <dd class="text-sm text-(--ui-text-highlighted)"><Timestamp :date="incident.openedAt" format="absolute" action="Opened" /></dd>
        </dl>
      </Panel>
      <Panel v-if="incident.resolvedAt">
        <dl class="flex flex-col gap-1">
          <dt class="text-xs text-(--ui-text-muted)"><MetaItem :icon="CircleCheckIcon">Resolved</MetaItem></dt>
          <dd class="text-sm text-(--ui-text-highlighted)">
            <Timestamp :date="incident.resolvedAt" format="relative" action="Resolved" /><span v-if="incident.resolvedBy && incident.resolvedBy !== 'auto'" class="text-(--ui-text-muted)"> by {{ incident.resolvedBy }}</span>
          </dd>
        </dl>
      </Panel>
      <Panel v-if="incident.acknowledgedAt">
        <dl class="flex flex-col gap-1">
          <dt class="text-xs text-(--ui-text-muted)"><MetaItem :icon="UserIcon">Acknowledged</MetaItem></dt>
          <dd class="text-sm text-(--ui-text-highlighted)">
            <Timestamp :date="incident.acknowledgedAt" format="relative" action="Acknowledged" /><span v-if="incident.acknowledgedBy" class="text-(--ui-text-muted)"> by {{ incident.acknowledgedBy }}</span>
          </dd>
        </dl>
      </Panel>
    </PanelGrid>

    <Panel title="Timeline" :icon="HistoryIcon" class="border-b border-(--ui-border)">
      <ol class="flex flex-col">
        <li v-for="(event, index) in events" :key="event.id" class="relative flex gap-3 pb-4 last:pb-0">
          <span v-if="index < events.length - 1" class="absolute top-6 bottom-0 left-[9px] w-px bg-(--ui-border)" aria-hidden="true" />
          <UIcon :name="eventIcon(event).icon" class="mt-0.5 size-[19px] shrink-0" :class="eventIcon(event).class" />
          <div class="flex min-w-0 flex-col gap-0.5">
            <p class="text-sm text-(--ui-text-highlighted)">{{ eventTitle(event) }}</p>
            <p v-if="event.detail" class="text-xs break-words text-(--ui-text-muted)">{{ event.detail }}</p>
            <p class="flex flex-wrap items-center gap-x-1 text-xs text-(--ui-text-dimmed)"><Timestamp :date="event.at" format="relative" /> · <Timestamp :date="event.at" format="absolute" /></p>
          </div>
        </li>
      </ol>
    </Panel>
  </template>
</template>
