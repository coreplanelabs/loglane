import type { InjectionKey } from "vue";

// Public pages (shared dashboards, snapshots) have no session: what they show offers nothing that writes,
// such as adding a marker, and no link into the app, such as a span's trace page. The page provides this;
// every chart and panel under it reads it.
const KEY: InjectionKey<boolean> = Symbol("read-only");

export function provideReadOnly(): void {
  provide(KEY, true);
}

export function useReadOnly(): boolean {
  return inject(KEY, false);
}

// A snapshot page opens the traces it froze in its own panel: "View trace" on an event uses this instead of
// the app's trace panel, for the traces `can` allows.
export type FrozenTraceOpener = { can: (traceId: string) => boolean; open: (traceId: string) => void };
const FROZEN_TRACES: InjectionKey<FrozenTraceOpener> = Symbol("frozen-traces");

export function provideFrozenTraces(opener: FrozenTraceOpener): void {
  provide(FROZEN_TRACES, opener);
}

export function useFrozenTraces(): FrozenTraceOpener | null {
  return inject(FROZEN_TRACES, null);
}
