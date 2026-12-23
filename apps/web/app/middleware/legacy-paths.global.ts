import { useWorkspace, useWorkspaces, WORKSPACE_COOKIE } from "~/composables/useWorkspace";
import { useSession } from "~/composables/useSession";
import { WORKSPACE_SECTIONS } from "~/utils/workspaces";

// Links from before workspaces (/explore?q=…, /settings/tokens), and any that still leave the slug out, open
// in the current workspace: the one open now, else the last one used, else wherever the person lands.
// These words are reserved, so no workspace can have them as its slug.
const SECTIONS = new Set<string>(WORKSPACE_SECTIONS);

export default defineNuxtRouteMiddleware(async (to) => {
  if (import.meta.server) return;
  const first = to.path.split("/")[1] ?? "";
  if (!SECTIONS.has(first)) return;
  const session = await useSession().ensure();
  if (!session?.authenticated) return navigateTo({ path: "/login", query: { redirect: to.fullPath } });
  const { slug } = useWorkspace();
  let target = slug.value;
  if (!target) {
    const { workspaces, load } = useWorkspaces();
    const lastId = useCookie<string | null>(WORKSPACE_COOKIE).value;
    const list = workspaces.value ?? (await load().catch(() => null));
    target = list?.find((w) => w.id === lastId)?.slug ?? list?.[0]?.slug ?? null;
  }
  if (!target) return navigateTo("/", { replace: true });
  return navigateTo(`/${target}${to.fullPath}`, { replace: true });
});
