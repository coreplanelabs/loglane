<script setup lang="ts">
import { Button } from "~/components/ui/button";
import { Icon } from "~/components/ui/icon";
import { PinIcon, PinOffIcon } from "~/utils/icons";

// Shows or hides the markers drawn on one chart. Each chart keeps its own choice, on by default.
const shown = defineModel<boolean>({ required: true });
</script>

<template>
  <UTooltip :text="shown ? 'Hide markers' : 'Show markers'">
    <Button
      variant="ghost"
      size="icon-xs"
      :aria-label="shown ? 'Hide markers' : 'Show markers'"
      :aria-pressed="shown"
      :class="shown ? 'text-(--ui-text-muted)' : 'text-(--ui-text-dimmed)'"
      @click="shown = !shown"
    >
      <Icon :icon="shown ? PinIcon : PinOffIcon" />
    </Button>
  </UTooltip>
</template>
