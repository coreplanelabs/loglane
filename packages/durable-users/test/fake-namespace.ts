// A DurableUser namespace for tests in other packages: in-memory preferences and workspace visits.
export function fakeUserNamespace(): DurableObjectNamespace {
  const objects = new Map<string, Record<string, unknown>>();
  return {
    idFromName: (name: string) => ({ name, toString: () => name }),
    get: (id: { name: string }) => {
      let object = objects.get(id.name);
      if (!object) {
        let preferences: Record<string, unknown> = {};
        const visits = new Map<string, number>();
        object = {
          init: async () => {},
          getPreferences: async () => preferences,
          setPreferences: async (patch: Record<string, unknown>) => (preferences = { ...preferences, ...patch }),
          recordWorkspaceVisit: async (workspaceId: string) => void visits.set(workspaceId, Date.now() + visits.size),
          lastWorkspaceId: async () => [...visits.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null,
          listWorkspaceVisits: async () => [...visits.entries()].map(([workspaceId, lastVisitedAt]) => ({ workspaceId, lastVisitedAt, visits: 1 })),
          forgetWorkspace: async (workspaceId: string) => void visits.delete(workspaceId),
        };
        objects.set(id.name, object);
      }
      return object;
    },
  } as unknown as DurableObjectNamespace;
}
