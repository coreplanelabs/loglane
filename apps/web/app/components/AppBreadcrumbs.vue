<script setup lang="ts">
import NodeIcon from "~/components/service-map/NodeIcon.vue";
import { useBreadcrumbMarkFor, useBreadcrumbTrail } from "~/composables/useBreadcrumbs";
import { useWorkspacePath } from "~/composables/useWorkspace";
import { sectionRoot } from "~/utils/breadcrumbs";
import { pathInWorkspace } from "~/utils/workspaces";
import { TABLE_GUTTER } from "~/utils/table-rows";

// The bar at the top of every app page: where the page sits, every ancestor a link,
// the page itself plain text. The trail comes from the route; a page names its own crumb with
// useBreadcrumbLabel, or replaces the trail with useBreadcrumbs. Pages can put small actions on its right
// with <Teleport to="#breadcrumb-actions" defer>; PageHeader puts its actions there, and its description in
// #breadcrumb-description.
const trail = useBreadcrumbTrail();
// The page's own crumb may carry a mark (a service's language logo): drawn before its label.
const mark = useBreadcrumbMarkFor();
// Text only: the sidebar already shows each section's icon.
// The first crumb always leads to its section's root, even on that page: a way to start the section over.
const route = useRoute();
const wp = useWorkspacePath();
const root = computed(() => {
  const section = sectionRoot(pathInWorkspace(route.path));
  return section ? wp(section) : undefined;
});
const items = computed(() => trail.value.map((crumb, index) => ({ label: crumb.label, to: crumb.to ?? (index === 0 ? root.value : undefined) })));
</script>

<template>
  <div class="flex h-(--ui-header-height) shrink-0 items-center justify-between gap-3 border-b border-(--ui-border)" :class="TABLE_GUTTER.band" data-breadcrumbs>
    <div class="flex min-w-0 flex-1 items-center gap-1.5">
      <slot name="start" />
      <UBreadcrumb
        :items="items"
        color="neutral"
        class="min-w-0 shrink-0"
        :ui="{
          list: 'gap-1',
          link: 'text-[13px]',
          linkLeadingIcon: 'size-4',
          linkLabel: 'truncate max-w-[40ch]',
          separatorIcon: 'size-3.5 text-(--ui-text-dimmed)',
        }"
      >
        <template #item-leading="{ index }">
          <NodeIcon v-if="mark && index === items.length - 1" v-bind="mark" />
        </template>
      </UBreadcrumb>
      <!-- The page's description and meta line (PageHeader teleports them here), so the page's body starts
           right under this bar instead of repeating its title. -->
      <div id="breadcrumb-description" class="ml-2 flex min-w-0 flex-1 items-center gap-3 text-xs text-(--ui-text-dimmed) max-md:hidden" />
    </div>
    <div id="breadcrumb-actions" class="flex shrink-0 items-center gap-1.5" />
  </div>
</template>
