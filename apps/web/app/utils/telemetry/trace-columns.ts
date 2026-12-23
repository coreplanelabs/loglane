import type { TelemetryEvent } from "./results";

export const BUILT_IN_COLUMNS = [
  { id: "service", label: "Service" },
  { id: "duration", label: "Duration" },
  { id: "self", label: "Self time" },
] as const;
export type BuiltInColumn = (typeof BUILT_IN_COLUMNS)[number]["id"];

const BUILT_IN_IDS = new Set<string>(BUILT_IN_COLUMNS.map((column) => column.id));

export function isBuiltInColumn(id: string): id is BuiltInColumn {
  return BUILT_IN_IDS.has(id);
}

export function columnLabel(id: string): string {
  return BUILT_IN_COLUMNS.find((column) => column.id === id)?.label ?? id;
}

const METADATA_PREFIX = "$metadata.";

const hasValue = (value: unknown) => value !== null && value !== undefined && value !== "";

// Every attribute key that holds a value on at least one span of the trace. The span's own fields
// come under $metadata.
export function spanAttributeKeys(events: TelemetryEvent[]): string[] {
  const keys = new Set<string>();
  for (const event of events) {
    for (const [key, value] of Object.entries(event.source)) if (hasValue(value)) keys.add(key);
    for (const [key, value] of Object.entries(event.$metadata)) if (hasValue(value)) keys.add(`${METADATA_PREFIX}${key}`);
  }
  return [...keys].sort((a, b) => Number(a.startsWith("$")) - Number(b.startsWith("$")) || a.localeCompare(b));
}

export function spanColumnValue(event: TelemetryEvent, key: string): string {
  const value: unknown = key.startsWith(METADATA_PREFIX) ? (event.$metadata as Record<string, unknown>)[key.slice(METADATA_PREFIX.length)] : event.source[key];
  if (!hasValue(value)) return "";
  return typeof value === "string" ? value : JSON.stringify(value);
}
