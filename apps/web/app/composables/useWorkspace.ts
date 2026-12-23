import { useWorkspacesApi } from "~/composables/useApi";
import type { LoglaneSettings } from "~/utils/api-types";
import { getApiError } from "~/utils/api-types";
import { type Member, type Membership, workspacePath } from "~/utils/workspaces";

// The workspace the app is in, from the slug at the front of the URL (/<slug>/explore).
// The workspace middleware resolves it before a workspace page opens, so every page
// and every API call (useWorkspaceUrl) can count on it.

const CURRENT = "workspace-current";
const SCOPES = "workspace-scopes";
const MISSING = "workspace-missing";
const LIST = "workspaces";
const MEMBERS = "workspace-members";

// The last workspace opened. The API reads it at sign-in when the user object has
// no record yet.
export const WORKSPACE_COOKIE = "workspace_id";
const COOKIE_OPTIONS = { maxAge: 60 * 60 * 24 * 365, path: "/", sameSite: "lax" as const };

// Shared state that belongs to one workspace. It is dropped when the app switches to another, so a page never
// shows the last workspace's settings, tokens or open panels.
const WORKSPACE_STATE_RESETS: Record<string, unknown> = {
  "loglane-settings": null,
  "loglane-settings-error": null,
  "onboarding-seen": false,
  "send-data-token": null,
  "send-data-token-failed": false,
  "send-data-api-key": null,
  "send-data-api-key-done": false,
  "trace-panel": null,
  "trace-panel-list": [],
  "marker-panel": null,
  "marker-panel-siblings": [],
  "last-app-path": "/explore",
};

// The workspaces the signed-in person belongs to, for the switcher, /new and the CLI approval page.
export function useWorkspaces() {
  const workspaces = useState<Membership[] | null>(LIST, () => null);
  // Whether the whole list came from the API: opening a workspace adds just that one to the list.
  const loaded = useState<boolean>(`${LIST}-loaded`, () => false);
  const api = useWorkspacesApi();

  async function load(force = false): Promise<Membership[]> {
    if (workspaces.value && loaded.value && !force) return workspaces.value;
    workspaces.value = await api.list();
    loaded.value = true;
    return workspaces.value;
  }

  function upsert(workspace: Membership) {
    const list = workspaces.value ?? [];
    workspaces.value = list.some((w) => w.id === workspace.id) ? list.map((w) => (w.id === workspace.id ? workspace : w)) : [...list, workspace];
  }

  function remove(id: string) {
    workspaces.value = (workspaces.value ?? []).filter((w) => w.id !== id);
  }

  return { workspaces, load, upsert, remove };
}

export function useWorkspace() {
  const current = useState<Membership | null>(CURRENT, () => null);
  const scopes = useState<string[]>(SCOPES, () => []);
  // The slug that did not resolve, and why: "not-found" (no such workspace, or not one of yours) or a message.
  const missing = useState<{ slug: string; reason: "not-found" | string } | null>(MISSING, () => null);
  const cookie = useCookie<string | null>(WORKSPACE_COOKIE, COOKIE_OPTIONS);
  const { workspaces, upsert } = useWorkspaces();
  const api = useWorkspacesApi();

  const id = computed(() => current.value?.id ?? null);
  const slug = computed(() => current.value?.slug ?? null);
  const isOwner = computed(() => current.value?.position === "owner");
  const can = (scope: string) => scopes.value.includes(scope);

  function resetWorkspaceState() {
    for (const [key, value] of Object.entries(WORKSPACE_STATE_RESETS)) {
      const state = useState(key);
      if (state.value !== undefined) state.value = Array.isArray(value) ? [] : value;
    }
  }

  // The scopes come with the workspace's settings (GET /api/v1/settings/{id} → member.scopes); the settings
  // seed useSettings, so the General page does not ask again.
  async function loadScopes(workspace: Membership) {
    try {
      const settings = await api.settings(workspace.id);
      if (current.value?.id !== workspace.id) return;
      scopes.value = settings.member?.scopes ?? [];
      useState<LoglaneSettings | null>("loglane-settings").value = settings;
    } catch {
      if (current.value?.id === workspace.id) scopes.value = [];
    }
  }

  async function setCurrent(workspace: Membership) {
    const changed = current.value?.id !== workspace.id;
    if (changed) {
      resetWorkspaceState();
      scopes.value = [];
    }
    current.value = workspace;
    missing.value = null;
    upsert(workspace);
    if (!changed) return;
    cookie.value = workspace.id;
    void api.visit(workspace.id).catch(() => null);
    await loadScopes(workspace);
  }

  // Finds the workspace a slug names among the person's workspaces. A slug that is not theirs (or does not
  // exist) leaves `missing` set, and the workspace pages show a not-found state instead.
  async function resolve(target: string): Promise<Membership | null> {
    if (current.value?.slug === target && !missing.value) return current.value;
    const known = workspaces.value?.find((w) => w.slug === target);
    try {
      const workspace = known ?? (await api.bySlug(target));
      await setCurrent(workspace);
      return workspace;
    } catch (error) {
      const status = getApiError("", error).status;
      if (status === 401) return null;
      current.value = null;
      scopes.value = [];
      missing.value = { slug: target, reason: status === 404 || status === 403 ? "not-found" : getApiError("Loglane could not open this workspace.", error).message };
      return null;
    }
  }

  // After a rename or a slug change: the URL follows the new slug.
  function replace(workspace: Membership) {
    current.value = workspace;
    upsert(workspace);
  }

  function forget() {
    current.value = null;
    scopes.value = [];
    cookie.value = null;
  }

  return { current, scopes, missing, id, slug, isOwner, can, resolve, setCurrent, replace, forget, loadScopes };
}

// Paths inside the current workspace: wp("/explore") → "/acme/explore". It reads the slug from the route,
// so a link drawn before a slug change still points at the page the person is on.
export function useWorkspacePath() {
  const route = useRoute();
  const current = useState<Membership | null>(CURRENT, () => null);
  const slugOf = () => (typeof route.params.workspace === "string" ? route.params.workspace : (current.value?.slug ?? ""));
  return <T>(to: T): T => workspacePath(slugOf(), to);
}

// One request per workspace however many components ask for its members at once.
const pendingMembers = new Map<string, Promise<Member[]>>();

// The members of the current workspace, read once per workspace: they name the people behind createdBy and
// lastEditedBy (user ids) across the app.
export function useMembers() {
  const byWorkspace = useState<Record<string, Member[] | undefined>>(MEMBERS, () => ({}));
  const current = useState<Membership | null>(CURRENT, () => null);
  const api = useWorkspacesApi();

  const members = computed<Member[] | null>(() => (current.value ? (byWorkspace.value[current.value.id] ?? null) : null));

  async function load(force = false): Promise<Member[]> {
    const workspaceId = current.value?.id;
    if (!workspaceId) return [];
    const cached = byWorkspace.value[workspaceId];
    if (cached && !force) return cached;
    let request = pendingMembers.get(workspaceId);
    if (!request || force) {
      request = api.members.list(workspaceId).finally(() => pendingMembers.delete(workspaceId));
      pendingMembers.set(workspaceId, request);
    }
    const list = await request;
    byWorkspace.value = { ...byWorkspace.value, [workspaceId]: list };
    return list;
  }

  function set(list: Member[]) {
    const workspaceId = current.value?.id;
    if (workspaceId) byWorkspace.value = { ...byWorkspace.value, [workspaceId]: list };
  }

  const person = (userId: string | null | undefined): Member | null => (userId ? (members.value?.find((m) => m.userId === userId) ?? null) : null);
  // How a person reads in text (a filter option, a sort key): their name, else their address. Someone who has
  // left the workspace is no longer in the list.
  const label = (userId: string | null | undefined): string => {
    const member = person(userId);
    if (member) return member.name || member.email;
    return userId ? "Former member" : "No author";
  };

  return { members, load, set, person, label };
}
