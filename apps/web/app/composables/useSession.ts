import type { Session } from "~/utils/api-types";

// The signed-in state, read once per page load and again after a sign-in or sign-out.
export function useSession() {
  const session = useState<Session | null>("loglane-session", () => null);
  const api = useApi();

  async function refresh(): Promise<Session | null> {
    try {
      const answer: unknown = await api.auth.session();
      // Anything but a session object (an HTML error page, an undecoded body) means the API is not reachable.
      session.value = answer && typeof answer === "object" && "providers" in answer ? (answer as Session) : null;
    } catch {
      session.value = null;
    }
    return session.value;
  }

  async function ensure(): Promise<Session | null> {
    return session.value ?? (await refresh());
  }

  async function logout() {
    await api.auth.logout().catch(() => null);
    session.value = null;
    // The next person to sign in on this browser starts without this one's workspaces.
    useState("workspace-current").value = null;
    useState("workspace-scopes").value = [];
    useState("workspaces").value = null;
    useState("workspaces-loaded").value = false;
    await navigateTo("/login");
  }

  return { session, refresh, ensure, logout };
}
