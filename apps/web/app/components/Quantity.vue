<script setup lang="ts">
import { splitUnit } from "~/utils/units";

// A formatted number with its unit drawn in grey: 214<span>ms</span>, 3.8<span>/min</span>. The figure keeps
// the colour around it (an error tone, a highlighted tile); only the unit is quieter.
const props = defineProps<{ text: string }>();
const parts = computed(() => splitUnit(props.text));
</script>

<template>
  <span class="tabular-nums"><template v-for="(part, index) in parts" :key="index"><span v-if="part.unit" class="text-(--ui-text-dimmed)">{{ part.text }}</span><template v-else>{{ part.text }}</template></template></span>
</template>
