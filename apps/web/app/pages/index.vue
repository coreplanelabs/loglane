<script setup lang="ts">
import { useApi } from "~/composables/useApi";
import { useSession } from "~/composables/useSession";
import { useWorkspaces, WORKSPACE_COOKIE } from "~/composables/useWorkspace";

// The root opens the person's workspace: the API's landing picks it (the last one used,
// an invite or company domain to join, or a first workspace made for them). If the landing cannot answer,
// the last workspace this browser opened, then the first of theirs; with none, /new.
definePageMeta({
  layout: false,
  middleware: [
    async () => {
      if (import.meta.server) return;
      const session = await useSession().ensure();
      if (!session?.authenticated) return navigateTo("/login", { replace: true });
      const landing = await useApi()
        .auth.landing()
        .catch(() => null);
      if (landing?.workspaceSlug) return navigateTo(`/${landing.workspaceSlug}`, { replace: true });
      const workspaces = await useWorkspaces()
        .load(true)
        .catch(() => []);
      const lastId = useCookie<string | null>(WORKSPACE_COOKIE).value;
      const last = workspaces.find((workspace) => workspace.id === lastId) ?? workspaces[0];
      return navigateTo(last ? `/${last.slug}` : "/new", { replace: true });
    },
  ],
});
useSeoMeta({ title: "Loglane" });
</script>

<template>
  <div class="min-h-dvh bg-(--ui-bg)" />
</template>
