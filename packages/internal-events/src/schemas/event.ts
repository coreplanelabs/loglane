import type { BaseInternalEvent } from "../envelope";

// One typed event: its name, the kind of resource it is about, and its payload.
export type Event<Type extends string, Resource extends string, Data extends Record<string, unknown>> = Omit<BaseInternalEvent, "type" | "resource" | "data"> & {
  type: Type;
  resource: { type: Resource; id: string };
  data: Data;
};
