import { alertEventTypes, type AlertInternalEvent } from "./alerts";
import { clientEventTypes, type ClientInternalEvent } from "./clients";
import { libraryEventTypes, type LibraryInternalEvent } from "./library";
import { mcpEventTypes, type McpInternalEvent } from "./mcp";
import { operationEventTypes, type OperationInternalEvent } from "./operations";
import { telemetryEventTypes, type TelemetryInternalEvent } from "./telemetry";
import { userEventTypes, type UserInternalEvent } from "./users";
import { workspaceEventTypes, type WorkspaceInternalEvent } from "./workspaces";

export type * from "./alerts";
export type * from "./clients";
export type * from "./library";
export type * from "./mcp";
export type * from "./operations";
export type * from "./telemetry";
export type * from "./users";
export type * from "./workspaces";

// Every event Loglane emits. A name is `<resource>.<past-tense verb>`.
export const internalEventTypeNames = [
  ...userEventTypes,
  ...workspaceEventTypes,
  ...libraryEventTypes,
  ...telemetryEventTypes,
  ...operationEventTypes,
  ...alertEventTypes,
  ...clientEventTypes,
  ...mcpEventTypes,
] as const;

export type InternalEventType = (typeof internalEventTypeNames)[number];

export type InternalEvent =
  | UserInternalEvent
  | WorkspaceInternalEvent
  | LibraryInternalEvent
  | TelemetryInternalEvent
  | OperationInternalEvent
  | AlertInternalEvent
  | ClientInternalEvent
  | McpInternalEvent;

const known: ReadonlySet<string> = new Set(internalEventTypeNames);
export function isInternalEventType(type: string): type is InternalEventType {
  return known.has(type);
}
