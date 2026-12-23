import type { InjectionKey, Ref } from "vue";
import { pathInWorkspace } from "~/utils/workspaces";

// The span a link asked to open in a trace: `?span=` on a trace's page, or the span the trace panel was
// opened on (provided by TracePanelHost, which wins over the route, so a panel opened over a trace page
// does not pick up that page's span). The waterfall and the diagram open its panel once the spans load.
const LINKED_SPAN: InjectionKey<Ref<string | null>> = Symbol("linked-span");

export function provideLinkedSpan(span: Ref<string | null>) {
  provide(LINKED_SPAN, span);
}

export function useLinkedSpan(): Ref<string | null> {
  const route = useRoute();
  const provided = inject(LINKED_SPAN, null);
  return computed(() => {
    if (provided) return provided.value;
    return pathInWorkspace(route.path).startsWith("/traces/") && typeof route.query.span === "string" ? route.query.span : null;
  });
}
