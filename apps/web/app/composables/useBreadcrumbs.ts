import type { MaybeRefOrGetter } from "vue";
import { toValue } from "vue";
import { useWorkspacePath } from "~/composables/useWorkspace";
import { breadcrumbTrail, type Crumb } from "~/utils/breadcrumbs";
import { pathInWorkspace } from "~/utils/workspaces";
import type { NodeType } from "~/utils/services-types";

// The breadcrumb bar at the top of the app layout reads the trail from the route (utils/breadcrumbs.ts). A page
// adds what the route cannot know:
//   useBreadcrumbLabel(() => rule.value?.name)          names the page's own (last) crumb once the record loads
//   useBreadcrumbs(() => [{ label: "Explorer", to: "/explore" }, { label: `Trace ${id}` }])   replaces the trail
// Crumb links are paths inside the workspace ("/explore"); the bar puts the slug in front.
// Both are keyed by the page's path and dropped when the page unmounts.
const labelsKey = "breadcrumb-labels";
const trailsKey = "breadcrumb-trails";

export function useBreadcrumbLabel(label: MaybeRefOrGetter<string | null | undefined>) {
  const labels = useState<Record<string, string | undefined>>(labelsKey, () => ({}));
  const path = useRoute().path.replace(/\/+$/, "");
  watch(
    () => toValue(label) || undefined,
    (value) => {
      labels.value = { ...labels.value, [path]: value };
    },
    { immediate: true },
  );
  onScopeDispose(() => {
    const { [path]: _gone, ...rest } = labels.value;
    labels.value = rest;
  });
}

export function useBreadcrumbs(trail: MaybeRefOrGetter<Crumb[]>) {
  const trails = useState<Record<string, Crumb[] | undefined>>(trailsKey, () => ({}));
  const path = useRoute().path.replace(/\/+$/, "");
  watch(
    () => toValue(trail),
    (value) => {
      trails.value = { ...trails.value, [path]: value };
    },
    { immediate: true, deep: true },
  );
  onScopeDispose(() => {
    const { [path]: _gone, ...rest } = trails.value;
    trails.value = rest;
  });
}

// What the page's own (last) crumb is, drawn before its label: a service's language logo, a database's
// product logo. Keyed by the page's path and dropped when the page unmounts, like the label.
export type BreadcrumbMark = { type: NodeType; name: string; system?: string | null; language?: string | null };
const marksKey = "breadcrumb-marks";
export function useBreadcrumbMark(mark: MaybeRefOrGetter<BreadcrumbMark | null | undefined>) {
  const marks = useState<Record<string, BreadcrumbMark | undefined>>(marksKey, () => ({}));
  const path = useRoute().path.replace(/\/+$/, "");
  watch(
    () => toValue(mark) ?? undefined,
    (value) => {
      marks.value = { ...marks.value, [path]: value };
    },
    { immediate: true, deep: true },
  );
  onScopeDispose(() => {
    const { [path]: _gone, ...rest } = marks.value;
    marks.value = rest;
  });
}
export function useBreadcrumbMarkFor() {
  const route = useRoute();
  const marks = useState<Record<string, BreadcrumbMark | undefined>>(marksKey, () => ({}));
  return computed(() => marks.value[route.path.replace(/\/+$/, "")] ?? null);
}

// The trail for the current route, for the layout's bar. The trail is worked out inside the workspace (the
// slug is not a crumb: the sidebar's switcher names the workspace), and its links get the slug back. Labels
// stay keyed by the full path, as pages register them.
export function useBreadcrumbTrail() {
  const route = useRoute();
  const wp = useWorkspacePath();
  const labels = useState<Record<string, string | undefined>>(labelsKey, () => ({}));
  const trails = useState<Record<string, Crumb[] | undefined>>(trailsKey, () => ({}));
  return computed<Crumb[]>(() => {
    const path = route.path.replace(/\/+$/, "");
    const inner = pathInWorkspace(path);
    const innerLabels = Object.fromEntries(Object.entries(labels.value).map(([key, value]) => [pathInWorkspace(key), value]));
    const trail = trails.value[path] ?? breadcrumbTrail(inner, innerLabels);
    return trail.map((crumb) => (crumb.to ? { ...crumb, to: wp(crumb.to) } : crumb));
  });
}
