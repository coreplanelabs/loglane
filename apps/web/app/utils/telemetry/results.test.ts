import { describe, expect, test } from "bun:test";
import {
  stackedSeries,
  STACKED_GROUPS,
  timeTickLabel,
  timeTicks,
  axisCalculationLabel,
  aggregateRows,
  bucketLabel,
  calculationsAsGroups,
  type ChartCalculation,
  countSeries,
  eventSummary,
  formatDuration,
  formatRows,
  invocationRows,
  type TelemetryCalculation,
  type TelemetryEvent,
} from "./results";

const T0 = Date.UTC(2026, 11, 2, 13, 34, 0);

function event(overrides: Partial<TelemetryEvent["$metadata"]> & { at?: number; source?: TelemetryEvent["source"] } = {}): TelemetryEvent {
  const { at = T0, source = {}, ...meta } = overrides;
  return { $metadata: { id: `${at}:x`, ...meta }, dataset: "otel", timestamp: at, source };
}

const aggregate = (value: number, service?: string) => ({
  value,
  count: value,
  interval: 60,
  sampleInterval: 1,
  groups: service ? [{ key: "$metadata.service", value: service }] : [],
});

const calculations: TelemetryCalculation[] = [
  {
    alias: "count",
    calculation: "count",
    aggregates: [aggregate(10, "api"), aggregate(4, "worker")],
    series: [{ time: "2026-12-02T13:34:00.000Z", data: [aggregate(6, "api"), aggregate(4, "worker")] }],
  },
  {
    alias: "Duration",
    calculation: "max($metadata.duration)",
    aggregates: [aggregate(250, "worker"), aggregate(90, "cron")],
    series: [],
  },
];

describe("calculations", () => {
  test("the table has one row per group, with a gap where a calculation returned none", () => {
    expect(aggregateRows(calculations).map((row) => [row.label, row.values])).toEqual([
      ["api", [10, undefined]],
      ["worker", [4, 250]],
      ["cron", [undefined, 90]],
    ]);
  });

  test("a query without group by reads as all events", () => {
    expect(aggregateRows([{ alias: "count", calculation: "count", aggregates: [aggregate(3)], series: [] }])[0]?.label).toBe("All events");
  });
});

describe("events histogram", () => {
  test("buckets label by their start, with the date once the window passes a day", () => {
    expect(bucketLabel("2026-12-02T13:34:00.000Z", 5 * 60_000)).toBe("13:34:00");
    // Past ten minutes the ticks are far enough apart that seconds only add noise.
    expect(bucketLabel("2026-12-02T13:34:00.000Z", 60 * 60_000)).toBe("13:34");
    expect(bucketLabel("2026-12-02T13:34:00.000Z", 6 * 3_600_000)).toBe("13:34");
    expect(bucketLabel("2026-12-02T13:34:00.000Z", 3 * 86_400_000)).toBe("Dec 2 13:34");
  });

  test("each bucket counts every aggregate in it", () => {
    expect(countSeries([{ time: "2026-12-02T13:34:00.000Z", data: [aggregate(2), aggregate(3)] }], 60_000)).toEqual([{ name: "Count", data: [{ x: "13:34:00", y: 5 }] }]);
  });
});

describe("requests", () => {
  test("a request starts at its first event, takes the longest duration and fails on any error", () => {
    const rows = invocationRows({
      req_old: [event({ at: T0 - 5000, service: "api", duration: 12 })],
      req_new: [
        event({ at: T0 + 20, level: "error", error: "boom" }),
        event({ at: T0, service: "worker", duration: 40, statusCode: 200, transactionName: "GET /items" }),
        event({ at: T0 + 10, duration: 25 }),
      ],
      req_empty: [],
    });
    expect(rows.map((row) => [row.requestId, row.timestamp, row.service, row.entry, row.duration, row.statusCode, row.failed])).toEqual([
      ["req_new", T0, "worker", "GET /items", 40, 200, true],
      ["req_old", T0 - 5000, "api", "", 12, undefined, false],
    ]);
  });

  test("without a duration field a request spans its first to its last event", () => {
    const [row] = invocationRows({ r: [event({ at: T0 }), event({ at: T0 + 300 })] });
    expect(row?.duration).toBe(300);
  });
});

describe("traces and events", () => {
  test("an event summary leads with service, level and duration, then the message", () => {
    expect(eventSummary(event({ service: "python-hello-world", level: "ERROR", duration: 6.26, message: "raise RemoteDisconnected" }))).toEqual({
      pills: [
        { kind: "service", text: "python-hello-world" },
        { kind: "level", text: "ERROR" },
        { kind: "duration", text: "6.3 ms" },
      ],
      text: "raise RemoteDisconnected",
    });
    expect(eventSummary(event({ source: { count: 3, note: "plain text" } })).text).toBe("plain text");
  });

  test("durations and row counts read compactly", () => {
    expect([0.123, 12.34, 1500, 125_000].map(formatDuration)).toEqual(["0.12 ms", "12.3 ms", "1.5 s", "2.1 min"]);
    expect([999, 316_000, 2_400_000].map(formatRows)).toEqual(["999", "316k", "2.4M"]);
  });
});

describe("calculationsAsGroups", () => {
  const calc = (alias: string, value: number): ChartCalculation => ({
    alias,
    calculation: alias,
    aggregates: [{ value, count: 1, groups: [], groupKey: "" }],
    series: [{ time: "2026-12-02T13:34:00.000Z", data: [{ value, count: 1, groups: [], groupKey: "" }] }],
  });

  test("draws several calculations as one, grouped by a short name", () => {
    const [merged, ...rest] = calculationsAsGroups([calc("p50(duration)", 10), calc("p95(duration)", 40)], (alias) => alias.slice(0, 3));
    expect(rest).toEqual([]);
    expect(merged?.aggregates.map((aggregate) => aggregate.groups[0]?.value)).toEqual(["p50", "p95"]);
    expect(merged?.series).toHaveLength(1);
    expect(merged?.series[0]?.data.map((point) => point.value)).toEqual([10, 40]);
  });

  test("leaves a single calculation alone", () => {
    const one = [calc("p50(duration)", 10)];
    expect(calculationsAsGroups(one, (alias) => alias)).toBe(one);
  });
});

describe("axisCalculationLabel", () => {
  test("drops key prefixes and adds the unit of durations", () => {
    expect(axisCalculationLabel("count")).toBe("count");
    expect(axisCalculationLabel("p95($metadata.duration)")).toBe("p95(duration) (ms)");
    expect(axisCalculationLabel("uniq($metadata.duration)")).toBe("uniq(duration)");
    expect(axisCalculationLabel("avg(http.status)")).toBe("avg(http.status)");
    expect(axisCalculationLabel("latency")).toBe("latency");
  });
});

describe("bucket labels stay unique", () => {
  test("sub-minute buckets over a longer range keep their seconds", () => {
    expect(bucketLabel("2026-12-07T14:05:30Z", 20 * 60_000)).toBe("14:05");
    expect(bucketLabel("2026-12-07T14:05:30Z", 20 * 60_000, 30_000)).toBe("14:05:30");
    expect(bucketLabel("2026-12-07T14:05:00Z", 20 * 60_000, 60_000)).toBe("14:05");
  });
  test("countSeries gives one bar per bucket", () => {
    const series = ["14:05:00", "14:05:30", "14:06:00"].map((time) => ({ time: `2026-12-07T${time}Z`, data: [{ groups: {}, value: 1 }] }));
    const [count] = countSeries(series as never, 20 * 60_000);
    expect(new Set(count?.data.map((point) => point.x)).size).toBe(3);
  });
});

describe("time axis ticks", () => {
  const day = Date.UTC(2026, 11, 3);
  test("land on round times, never more than fit", () => {
    const week = timeTicks(day + 12 * 3_600_000 + 13 * 60_000, day + 7 * 86_400_000, 4);
    expect(week.values.length).toBeLessThanOrEqual(4);
    expect(week.values.every((tick) => tick % week.stepMs === 0)).toBe(true);
    expect(week.values.map((tick) => timeTickLabel(tick, week.stepMs, 7 * 86_400_000))).toEqual(["Dec 5", "Dec 7", "Dec 9"]);
  });
  test("show the time within a day, and the date at midnight across days", () => {
    const hours = timeTicks(day + 3_600_000, day + 7 * 3_600_000, 6);
    expect(hours.values.map((tick) => timeTickLabel(tick, hours.stepMs, 6 * 3_600_000))).toEqual(
      ["01:00", "02:00", "03:00", "04:00", "05:00", "06:00", "07:00"].filter((_, i) => i % (hours.stepMs / 3_600_000) === 0),
    );
    const twoDays = timeTicks(day - 6 * 3_600_000, day + 30 * 3_600_000, 8);
    expect(twoDays.values.map((tick) => timeTickLabel(tick, twoDays.stepMs, 36 * 3_600_000))).toContain("Dec 3");
    expect(twoDays.values.map((tick) => timeTickLabel(tick, twoDays.stepMs, 36 * 3_600_000))).toContain("12:00");
  });
});

test("bars over time keep the heaviest groups and add the rest up as Other", () => {
  const groups = Array.from({ length: STACKED_GROUPS + 2 }, (_, index) => [{ key: "service", value: `s${index}` }]);
  const calculation = {
    alias: "COUNT",
    calculation: "count",
    aggregates: groups.map((group, index) => ({ groups: group, value: 100 - index, count: 1 })),
    series: ["2026-12-10T00:00:00Z", "2026-12-10T00:01:00Z"].map((time) => ({ time, data: groups.map((group) => ({ groups: group, value: 1, count: 1 })) })),
  } as unknown as Parameters<typeof stackedSeries>[0][number];
  const { series, times, bucketMs } = stackedSeries([calculation]);
  expect(series.map((entry) => entry.name)).toEqual([...groups.slice(0, STACKED_GROUPS).map((group) => String(group[0]?.value)), "Other"]);
  expect(series.at(-1)?.data.map((point) => point.y)).toEqual([2, 2]);
  expect(times).toHaveLength(2);
  expect(bucketMs).toBe(60_000);
  expect(stackedSeries([])).toEqual({ series: [], times: [], bucketMs: undefined });
});
