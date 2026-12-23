import { CLIENT_HEADERS } from "~/composables/useApi";
import type { Membership } from "~/utils/workspaces";

// Reports each page the app shows as a page.viewed internal event. The route
// pattern (/:workspace/dashboards/:id) says which page; the path is sent without its query or fragment, which
// can carry searches and tokens. Signed-out pages (sign-in, a public link) are not reported.
const PUBLIC_PREFIXES = ["/login", "/signup", "/verify-email", "/forgot-password", "/share", "/snapshot"];

function routePattern(path: string | undefined): string | null {
  return path ? path.replace(/\(\)/g, "").replace(/\(\.\*\)\*/g, "*") : null;
}

export default defineNuxtPlugin((nuxtApp) => {
  const router = useRouter();
  let referrer: string | null = null;
  router.afterEach((to, from, failure) => {
    if (failure || to.path === from.path) return;
    if (PUBLIC_PREFIXES.some((prefix) => to.path === prefix || to.path.startsWith(`${prefix}/`))) return;
    const previous = referrer;
    referrer = to.path;
    // After the page's middleware has set the open workspace.
    void nuxtApp.runWithContext(async () => {
      await nextTick();
      if (!useState("loglane-session").value) return;
      const workspace = useState<Membership | null>("workspace-current").value;
      const inWorkspace = workspace && to.params.workspace === workspace.slug;
      const event = { type: "page.viewed", path: to.path, route: routePattern(to.matched.at(-1)?.path), referrer: previous, title: document.title || null };
      try {
        await $fetch(inWorkspace ? `/api/v1/events/${workspace.id}` : "/api/v1/events", {
          method: "POST",
          body: { events: [event] },
          headers: CLIENT_HEADERS,
          credentials: "same-origin",
          keepalive: true,
        });
      } catch {
        // A page view that cannot be reported is not worth an error.
      }
    });
  });
});
