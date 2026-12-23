import { shallowRef } from "vue";

// The time zone every time on the page is shown in: UTC, or the viewer's own zone (an IANA name such as
// America/Los_Angeles). The timeframe picker sets it, the timezone plugin restores it from a cookie, and the
// formatters below read it, so a change redraws every timestamp, axis and label that reads them.
// It is module state rather than per-request: the server renders with the zone of the request it is on, and
// the client sets it again before it hydrates.
export const UTC = "UTC";
export const displayZone = shallowRef<string>(UTC);

// The browser's own zone; UTC on the server, where there is none to read.
export function browserZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || UTC;
  } catch {
    return UTC;
  }
}

export function isValidZone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

const formatters = new Map<string, Intl.DateTimeFormat>();
function partsFormatter(zone: string): Intl.DateTimeFormat {
  let formatter = formatters.get(zone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
      hourCycle: "h23",
    });
    formatters.set(zone, formatter);
  }
  return formatter;
}

export type WallTime = { year: number; month: number; day: number; hour: number; minute: number; second: number };

// The calendar date and clock time `ms` reads as in the zone (month 1-12).
export function wallTime(ms: number, zone = displayZone.value): WallTime {
  if (zone === UTC) {
    const date = new Date(ms);
    return {
      year: date.getUTCFullYear(),
      month: date.getUTCMonth() + 1,
      day: date.getUTCDate(),
      hour: date.getUTCHours(),
      minute: date.getUTCMinutes(),
      second: date.getUTCSeconds(),
    };
  }
  const parts: Record<string, number> = {};
  for (const part of partsFormatter(zone).formatToParts(new Date(ms))) if (part.type !== "literal") parts[part.type] = Number(part.value);
  return { year: parts.year ?? 1970, month: parts.month ?? 1, day: parts.day ?? 1, hour: (parts.hour ?? 0) % 24, minute: parts.minute ?? 0, second: parts.second ?? 0 };
}

// How far the zone's clock is ahead of UTC at `ms`, in milliseconds (negative west of Greenwich).
export function zoneOffsetMs(ms: number, zone = displayZone.value): number {
  if (zone === UTC) return 0;
  const wall = wallTime(ms, zone);
  const asUtc = Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute, wall.second);
  return asUtc - Math.floor(ms / 1000) * 1000;
}

const pad = (value: number) => String(value).padStart(2, "0");

// A datetime-local input's value ("2026-12-09T14:05") for `ms`, read in the zone; and back. The input
// carries no zone of its own, so it reads and writes the zone the page shows.
export function toZonedInput(ms: number, withSeconds = false, zone = displayZone.value): string {
  const wall = wallTime(ms, zone);
  const value = `${wall.year}-${pad(wall.month)}-${pad(wall.day)}T${pad(wall.hour)}:${pad(wall.minute)}`;
  return withSeconds ? `${value}:${pad(wall.second)}` : value;
}
export function fromZonedInput(value: string, zone = displayZone.value): number {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(value);
  if (!match) return Number.NaN;
  const [year, month, day, hour, minute, second] = match.slice(1).map((part) => Number(part ?? 0));
  const asUtc = Date.UTC(year || 1970, (month || 1) - 1, day || 1, hour || 0, minute || 0, second || 0);
  // The zone's offset at that wall time: guessed from the UTC reading, then corrected once for a DST edge.
  const first = asUtc - zoneOffsetMs(asUtc, zone);
  return asUtc - zoneOffsetMs(first, zone);
}

// The zone's names: "UTC" / "PST" short (for labels such as "Time (PST)"), and "Pacific Standard Time"
// long (for the picker). Short names Intl spells as an offset ("GMT+2") are kept as they are.
export function zoneName(style: "short" | "long", zone = displayZone.value, at = Date.now()): string {
  if (zone === UTC) return style === "short" ? "UTC" : "Coordinated Universal Time";
  try {
    const part = new Intl.DateTimeFormat("en-US", { timeZone: zone, timeZoneName: style }).formatToParts(new Date(at)).find((entry) => entry.type === "timeZoneName");
    return part?.value ?? zone;
  } catch {
    return zone;
  }
}
// "Pacific Standard Time (PST)", as the picker lists a zone.
export function zoneTitle(zone: string, at = Date.now()): string {
  return `${zoneName("long", zone, at)} (${zoneName("short", zone, at)})`;
}

// The short name of the zone the page shows, for labels: "Time (PST)", "Dec 7, 13:36 UTC".
export function zoneLabel(at = Date.now()): string {
  return zoneName("short", displayZone.value, at);
}
