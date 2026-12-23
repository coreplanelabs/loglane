<script setup lang="ts">
import { Button } from "~/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "~/components/ui/dropdown-menu";
import { Icon } from "~/components/ui/icon";
import type { SavedQuery } from "~/utils/api-types";
import { CopyPlusIcon, EllipsisIcon, LayoutDashboardIcon, PencilIcon, RotateCcwIcon, SaveIcon, SentIcon } from "~/utils/icons";

// The Explorer page's "..." menu: saving the query on screen (Save, or Save query… for a new one; Save as new,
// Rename and Discard changes for a saved one), then Add to dashboard and Send data. Saved queries open from
// the quick open in the query builder's header.
defineProps<{ active: SavedQuery | null; modified: boolean; busy: boolean; pinnable: boolean }>();
const emit = defineEmits<{ save: []; saveAs: []; rename: []; discard: []; addToDashboard: []; sendData: [] }>();

const open = ref(false);
</script>

<template>
  <DropdownMenu v-model:open="open">
    <DropdownMenuTrigger as-child>
      <Button variant="ghost" size="icon-sm" aria-label="More actions"><Icon :icon="EllipsisIcon" /></Button>
    </DropdownMenuTrigger>
    <DropdownMenuContent align="end" class="w-56">
      <DropdownMenuItem text-value="Save" :disabled="busy || (!!active && !modified)" @select="emit('save')">
        <Icon :icon="SaveIcon" />
        <span class="min-w-0 flex-1">{{ active ? "Save" : "Save query…" }}</span>
        <span v-if="active && !modified" class="shrink-0 text-xs text-(--ui-text-dimmed)">Saved</span>
      </DropdownMenuItem>
      <template v-if="active">
        <DropdownMenuItem text-value="Save as new query" @select="emit('saveAs')"><Icon :icon="CopyPlusIcon" />Save as new query…</DropdownMenuItem>
        <DropdownMenuItem text-value="Rename" @select="emit('rename')"><Icon :icon="PencilIcon" />Rename…</DropdownMenuItem>
        <DropdownMenuItem text-value="Discard changes" :disabled="!modified" @select="emit('discard')"><Icon :icon="RotateCcwIcon" />Discard changes</DropdownMenuItem>
      </template>
      <DropdownMenuSeparator />
      <DropdownMenuItem text-value="Add to dashboard" :disabled="!pinnable" @select="emit('addToDashboard')">
        <Icon :icon="LayoutDashboardIcon" />
        <span class="min-w-0 flex-1">
          Add to dashboard
          <span v-if="!pinnable" class="block text-xs text-(--ui-text-dimmed)">Fill in every calculation first</span>
        </span>
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem text-value="Send data" @select="emit('sendData')">
        <Icon :icon="SentIcon" />Send data
      </DropdownMenuItem>
    </DropdownMenuContent>
  </DropdownMenu>
</template>
