import type { InjectionKey, Ref } from "vue";
import { defaultExplorerQuery, type ExplorerQuery } from "~/utils/telemetry/query";

// The builder's pickers read keys and values over the draft's datasets and time range.
export interface TelemetryBuilderContext {
  query: Ref<ExplorerQuery>;
  /** A snapshot's query, shown and not edited: no Add, no remove, nothing opens. */
  readonly?: boolean;
}

export const telemetryBuilderContextKey: InjectionKey<TelemetryBuilderContext> = Symbol("telemetryBuilderContext");

export function useTelemetryBuilderContext(): TelemetryBuilderContext {
  return inject(telemetryBuilderContextKey, null) ?? { query: ref(defaultExplorerQuery()) };
}
