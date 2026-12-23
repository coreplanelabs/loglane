<script setup lang="ts">
import { Logo, type LogoName } from "@loglane/logos";

// Beside the new workspace form: a small service map, drawn at an angle. Decoration only.
type Node = { name: string; type: string; logo: LogoName; x: number; y: number; delay: number; alert?: boolean };
const NODES: Node[] = [
  { name: "gateway", type: "Service · Workers", logo: "CloudflareWorkers", x: 230, y: 20, delay: 0 },
  { name: "storefront", type: "Service · Node.js", logo: "NodeJs", x: 40, y: 150, delay: 0.15 },
  { name: "payments", type: "Service · Java", logo: "Java", x: 330, y: 150, delay: 0.3, alert: true },
  { name: "recommendations", type: "Service · Python", logo: "Python", x: 0, y: 290, delay: 0.45 },
  { name: "cache", type: "Database · Redis", logo: "Redis", x: 165, y: 290, delay: 0.55 },
  { name: "orders-db", type: "Database · Postgres", logo: "Postgresql", x: 330, y: 290, delay: 0.65 },
  { name: "api.stripe.com", type: "HTTP", logo: "Stripe", x: 480, y: 290, delay: 0.75 },
  { name: "jobs", type: "Service · Kubernetes", logo: "Kubernetes", x: 250, y: 415, delay: 0.9 },
];
const EDGES = [
  "M318 43 C 270 100, 180 120, 128 173",
  "M318 43 C 350 90, 390 120, 418 173",
  "M128 173 C 115 220, 100 260, 88 313",
  "M418 173 C 370 220, 300 260, 253 313",
  "M418 173 C 418 220, 418 260, 418 313",
  "M418 173 C 470 220, 530 260, 568 313",
  "M418 313 C 400 360, 365 400, 338 438",
];
</script>

<template>
  <div class="pointer-events-none absolute inset-0 flex items-center justify-center overflow-hidden select-none" aria-hidden="true">
    <div
      class="shrink-0 opacity-70 [mask-image:radial-gradient(ellipse_80%_75%_at_50%_48%,black_50%,transparent_88%)] dark:opacity-45"
      style="transform: perspective(2200px) rotateX(16deg) rotateY(-18deg) rotateZ(3deg) scale(1.3)"
    >
      <div class="drift relative h-[500px] w-[660px]">
        <svg viewBox="0 0 660 500" class="absolute inset-0 size-full text-(--ui-border-accented)">
          <path v-for="d in EDGES" :key="d" :d="d" class="edge" stroke="currentColor" stroke-width="1.5" fill="none" />
        </svg>
        <div v-for="node in NODES" :key="node.name" class="node absolute" :style="{ left: `${node.x}px`, top: `${node.y}px`, animationDelay: `${node.delay}s` }">
          <div class="flex w-44 items-center gap-2.5 rounded-lg border border-(--ui-border) bg-(--ui-bg) px-3 py-2 shadow-lg">
            <Logo :name="node.logo" class="size-5 shrink-0" />
            <div class="min-w-0 flex-1">
              <div class="truncate text-xs font-medium text-(--ui-text)">{{ node.name }}</div>
              <div class="truncate text-[10px] text-(--ui-text-dimmed)">{{ node.type }}</div>
            </div>
            <span class="dot size-1.5 shrink-0 rounded-full" :class="node.alert ? 'bg-(--ui-warning)' : 'bg-(--ui-success)'" />
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.edge {
  stroke-dasharray: 4 4;
  animation: edge-flow 1.4s linear infinite;
}

@keyframes edge-flow {
  to {
    stroke-dashoffset: -16;
  }
}

.node {
  animation: node-in 0.7s cubic-bezier(0.22, 1, 0.36, 1) both;
}

@keyframes node-in {
  from {
    opacity: 0;
    transform: translateY(14px) scale(0.96);
  }
}

.drift {
  animation: drift 9s ease-in-out infinite alternate;
}

@keyframes drift {
  from {
    transform: translateY(4px);
  }
  to {
    transform: translateY(-8px);
  }
}

.dot {
  animation: dot 2.4s ease-in-out infinite;
}

@keyframes dot {
  50% {
    opacity: 0.35;
  }
}

@media (prefers-reduced-motion: reduce) {
  .edge,
  .node,
  .drift,
  .dot {
    animation: none;
  }
}
</style>
