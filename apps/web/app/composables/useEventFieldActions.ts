import type { InjectionKey } from "vue";
import type { ExplorerQuery } from "~/utils/telemetry/query";

// The Explorer page offers its query to the events it shows: each row of an event's JSON then gets a menu to
// filter on it, group by it or chart it. Elsewhere (the trace slideover, markers, a
// dashboard) nothing is provided and the rows have no menu.
export type EventFieldActions = (change: (query: ExplorerQuery) => ExplorerQuery) => void;
const KEY: InjectionKey<EventFieldActions> = Symbol("event-field-actions");

export function provideEventFieldActions(actions: EventFieldActions): void {
  provide(KEY, actions);
}

export function useEventFieldActions(): EventFieldActions | null {
  return inject(KEY, null);
}
