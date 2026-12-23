import { useSession } from "~/composables/useSession";

// The app pages need a session. The landing page and the sign-in pages do not use this middleware.
export default defineNuxtRouteMiddleware(async (to) => {
  if (import.meta.server) return;
  const session = await useSession().ensure();
  if (session?.authenticated) return;
  return navigateTo({ path: "/login", query: { redirect: to.fullPath } });
});
