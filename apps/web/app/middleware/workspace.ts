import { useWorkspace } from "~/composables/useWorkspace";

// Every page under /[workspace] runs after `auth`: it resolves the slug to one of the person's workspaces
// before the page opens, so the page and its API calls have the workspace id. A slug that is not theirs
// leaves useWorkspace().missing set, and pages/[workspace].vue shows the not-found state.
export default defineNuxtRouteMiddleware(async (to) => {
  if (import.meta.server) return;
  const slug = typeof to.params.workspace === "string" ? to.params.workspace : "";
  if (!slug) return;
  await useWorkspace().resolve(slug);
});
