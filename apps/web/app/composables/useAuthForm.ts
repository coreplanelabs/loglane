import { useWorkspacesApi } from "~/composables/useApi";
import { useSession } from "~/composables/useSession";
import { useWorkspaces } from "~/composables/useWorkspace";
import { getApiError } from "~/utils/api-types";
import { type Landing, landingPath, localPath } from "~/utils/workspaces";

// What the sign-in pages share: where to go once signed in (only a path on this site, so the page cannot be
// an open redirect), the invite they may carry (?invite=<token>), and turning a failed request into one
// sentence.
export function useAuthForm() {
  const route = useRoute();
  const { refresh } = useSession();
  const { workspaces } = useWorkspaces();
  const workspacesApi = useWorkspacesApi();

  // "/" means nowhere in particular: the sign-in lands in the workspace the API picks.
  const redirect = computed(() => {
    const value = typeof route.query.redirect === "string" ? route.query.redirect : "/";
    return localPath(value);
  });
  const invite = computed(() => (typeof route.query.invite === "string" && route.query.invite ? route.query.invite : null));

  // `landing` is what the sign-in response said; `joined` the slug of the workspace the invite is for, when
  // the landing already put the person in it.
  async function finish(landing?: Landing, inviteSlug?: string | null) {
    await refresh();
    workspaces.value = null;
    let target = landingPath(landing, redirect.value);
    if (invite.value && (!inviteSlug || landing?.workspaceSlug !== inviteSlug)) {
      // The landing accepts invites sent to the person's address; this covers an invite it did not reach.
      const joined = await workspacesApi.invites.accept(invite.value).catch(() => null);
      if (joined && redirect.value === "/") target = `/${joined.slug}`;
    }
    await navigateTo(target, { replace: true });
  }

  function message(error: unknown, fallback: string): string {
    const status = (error as { statusCode?: number }).statusCode;
    if (status === 429) return "Too many attempts. Wait a minute and try again.";
    return getApiError(fallback, error).message;
  }

  // The query the sign-in pages pass to each other, so the redirect and the invite survive the hops.
  const carried = computed(() => ({ redirect: redirect.value, ...(invite.value ? { invite: invite.value } : {}) }));

  return { redirect, invite, carried, finish, message };
}
