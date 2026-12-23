import { afterEach, describe, expect, test } from "bun:test";
import { displayZone, fromZonedInput, toZonedInput, UTC, wallTime, zoneOffsetMs, zoneTitle } from "./timezone";
import { formatTimestamp, timeTickLabel, timeTicks } from "./telemetry/results";

afterEach(() => {
  displayZone.value = UTC;
});

describe("time zones", () => {
  const ms = Date.UTC(2026, 11, 7, 13, 36, 23);
  test("UTC is the default, and reads as it always has", () => {
    expect(formatTimestamp(ms)).toBe("Dec 7, 13:36:23");
    expect(toZonedInput(ms)).toBe("2026-12-07T13:36");
  });
  test("a chosen zone moves every time to its clock, and typed times back", () => {
    displayZone.value = "America/Los_Angeles";
    expect(formatTimestamp(ms)).toBe("Dec 7, 05:36:23");
    expect(zoneOffsetMs(ms)).toBe(-8 * 3_600_000);
    expect(toZonedInput(ms, true)).toBe("2026-12-07T05:36:23");
    expect(fromZonedInput("2026-12-07T05:36:23")).toBe(ms);
    expect(fromZonedInput("2026-12-07T05:36")).toBe(ms - 23_000);
    // Summer time is an hour closer.
    expect(wallTime(Date.UTC(2026, 6, 1, 12)).hour).toBe(5);
    expect(fromZonedInput("2026-07-01T05:00")).toBe(Date.UTC(2026, 6, 1, 12));
    expect(zoneTitle("America/Los_Angeles", ms)).toBe("Pacific Standard Time (PST)");
  });
  test("day ticks land on the zone's midnights", () => {
    displayZone.value = "America/Los_Angeles";
    const to = Date.UTC(2026, 11, 9, 20);
    const ticks = timeTicks(to - 7 * 86_400_000, to, 4);
    expect(ticks.values.every((tick) => wallTime(tick).hour === 0)).toBe(true);
    expect(ticks.values.map((tick) => timeTickLabel(tick, ticks.stepMs, 7 * 86_400_000))[0]).toMatch(/^Dec \d$/);
  });
});
