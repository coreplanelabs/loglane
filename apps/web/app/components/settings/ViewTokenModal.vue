<script setup lang="ts">
import { Button } from "~/components/ui/button";
import { Icon } from "~/components/ui/icon";
import { TOKEN_KIND_LABELS } from "~/composables/tokens/useTokens";
import type { TokenKind } from "~/utils/api-types";
import { AlertCircleIcon, CopyIcon, EyeIcon, EyeOffIcon } from "~/utils/icons";

// Shows a secret the API returned at creation. Loglane stores only its hash, so this is the only time it is readable.
const open = defineModel<boolean>("open", { default: false });
const props = defineProps<{ kind: TokenKind; name: string; secret: string }>();

const { copy } = useClipboard();
const toast = useToast();
const showToken = ref(true);
const label = computed(() => TOKEN_KIND_LABELS[props.kind]);

async function copySecret() {
  await copy(props.secret);
  toast.add({ title: `Copied the ${label.value.one}` });
}
</script>

<template>
  <UModal v-model:open="open" :title="`${label.one.charAt(0).toUpperCase()}${label.one.slice(1)} created`" :description="name" :ui="{ content: 'sm:max-w-2xl' }">
    <template #body>
      <div class="space-y-4">
        <div class="flex items-start gap-2.5 rounded-lg bg-(--ui-warning)/10 p-3 text-sm text-(--ui-text)">
          <Icon :icon="AlertCircleIcon" class="mt-0.5 size-4 shrink-0 text-(--ui-warning)" />
          <span>Copy it now. Loglane stores only a hash of it and cannot show it again.</span>
        </div>
        <div class="rounded-lg shadow-hairline">
          <div class="flex items-center justify-between gap-3 px-4 py-3">
            <div class="flex min-w-0 items-center gap-3">
              <span class="w-12 shrink-0 text-xs font-medium text-(--ui-text-dimmed)">{{ kind === "api" ? "Key" : "Token" }}</span>
              <span class="truncate font-mono text-sm text-(--ui-text)">
                <template v-if="showToken">{{ secret }}</template>
                <span v-else class="select-none">&bull;&bull;&bull;&bull;&bull;&bull;&bull;&bull;&bull;&bull;&bull;&bull;&bull;&bull;&bull;&bull;&bull;&bull;&bull;&bull;&bull;&bull;&bull;&bull;</span>
              </span>
            </div>
            <div class="flex shrink-0 items-center gap-1">
              <Button variant="ghost" size="icon-xs" :aria-label="showToken ? 'Hide' : 'Show'" @click="showToken = !showToken"><Icon :icon="showToken ? EyeOffIcon : EyeIcon" /></Button>
              <Button variant="ghost" size="icon-xs" aria-label="Copy" @click="copySecret"><Icon :icon="CopyIcon" /></Button>
            </div>
          </div>
        </div>
        <slot />
      </div>
    </template>
    <template #footer>
      <div class="flex w-full justify-end">
        <Button variant="secondary" @click="open = false">Done</Button>
      </div>
    </template>
  </UModal>
</template>
