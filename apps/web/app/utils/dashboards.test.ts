import { describe, expect, test } from "bun:test";
import {
  canPinToDashboard,
  chartTypesFor,
  createLimiter,
  defaultWidgetTitle,
  moveWidget,
  newWidget,
  rangeFromRouteQuery,
  rangeToRouteQuery,
  statisticOf,
  suggestWidget,
} from "./dashboards";
import { defaultExplorerQuery } from "./telemetry/query";
import type { TelemetryCalculation } from "./telemetry/results";

const aggregate = (value: number, groups: Array<{ key: string; value: string }> = []) => ({ value, count: value, interval: 300, sampleInterval: 1, groups });

describe("what can go on a dashboard", () => {
  test("complete calculation queries, and any other view as a list", () => {
    expect(canPinToDashboard(defaultExplorerQuery())).toBe(true);
    expect(canPinToDashboard({ ...defaultExplorerQuery(), view: "events" })).toBe(true);
    expect(canPinToDashboard({ ...defaultExplorerQuery(), calculations: [{ operator: "p95" }] })).toBe(false);
  });

  test("a new widget takes a copy of the query and a title", () => {
    const query = defaultExplorerQuery();
    const widget = newWidget(query, "Errors");
    expect(widget.title).toBe("Errors");
    expect(widget.query).toEqual(query);
    expect(widget.query).not.toBe(query);
    expect(defaultWidgetTitle(query)).toBe("count");
    expect(defaultWidgetTitle({ ...query, calculations: [] })).toBe("Untitled");
  });

  test("a grouped query suggests bars, an ungrouped one a line", () => {
    expect(suggestWidget(defaultExplorerQuery()).type).toBe("timeseries");
    expect(suggestWidget({ ...defaultExplorerQuery(), groupBys: [{ type: "string", value: "$metadata.service" }] }).type).toBe("bar");
    expect(suggestWidget({ ...defaultExplorerQuery(), view: "traces" })).toEqual({ type: "list", width: 12 });
    expect(defaultWidgetTitle({ ...defaultExplorerQuery(), view: "invocations" })).toBe("Requests");
  });
});

describe("big number", () => {
  test("an ungrouped calculation gives its value and series", () => {
    const calc: TelemetryCalculation = {
      alias: "count",
      calculation: "count",
      aggregates: [aggregate(42)],
      series: [
        { time: "a", data: [aggregate(10)] },
        { time: "b", data: [] },
      ],
    };
    expect(statisticOf([calc])).toEqual({ value: 42, label: null, alias: "count", series: [10, 0] });
  });

  test("a grouped one shows its top group, named, and that group's series", () => {
    const api = [{ key: "$metadata.service", value: "api" }];
    const web = [{ key: "$metadata.service", value: "web" }];
    const calc: TelemetryCalculation = {
      alias: "count",
      calculation: "count",
      aggregates: [aggregate(9, api), aggregate(3, web)],
      series: [{ time: "a", data: [aggregate(1, web), aggregate(5, api)] }],
    };
    expect(statisticOf([calc])).toMatchObject({ value: 9, label: "api", series: [5] });
    expect(statisticOf([]).value).toBeUndefined();
  });
});

test("widgets move one place left or right and stay put at the ends", () => {
  expect(moveWidget(["a", "b", "c"], 0, 1)).toEqual(["b", "a", "c"]);
  expect(moveWidget(["a", "b", "c"], 2, -1)).toEqual(["a", "c", "b"]);
  expect(moveWidget(["a", "b", "c"], 0, -1)).toEqual(["a", "b", "c"]);
});

test("the range round-trips through the URL, and bad values fall back", () => {
  const fallback = { kind: "relative" as const, ms: 3_600_000 };
  expect(rangeFromRouteQuery(rangeToRouteQuery({ kind: "relative", ms: 86_400_000 }), fallback)).toEqual({ kind: "relative", ms: 86_400_000 });
  expect(rangeFromRouteQuery(rangeToRouteQuery({ kind: "absolute", from: 1000, to: 5000 }), fallback)).toEqual({ kind: "absolute", from: 1000, to: 5000 });
  expect(rangeFromRouteQuery({ from: "9", to: "3" }, fallback)).toEqual(fallback);
  expect(rangeFromRouteQuery({ last: "abc" }, fallback)).toEqual(fallback);
});

test("the limiter runs at most n tasks at once, in order", async () => {
  const limit = createLimiter(2);
  let running = 0;
  let peak = 0;
  const order: number[] = [];
  const task = (n: number) => () =>
    new Promise<number>((resolve) => {
      running += 1;
      peak = Math.max(peak, running);
      order.push(n);
      setTimeout(() => {
        running -= 1;
        resolve(n);
      }, 5);
    });
  expect(await Promise.all([1, 2, 3, 4, 5].map((n) => limit(task(n))))).toEqual([1, 2, 3, 4, 5]);
  expect(peak).toBe(2);
  expect(order).toEqual([1, 2, 3, 4, 5]);
});

test("a heatmap query suggests a full-width heatmap, and only a heatmap query can be one", () => {
  const latency = { ...defaultExplorerQuery(), calculations: [{ operator: "heatmap" as const, key: "$metadata.duration", keyType: "number" as const }] };
  expect(suggestWidget(latency)).toEqual({ type: "heatmap", width: 12 });
  expect(chartTypesFor(latency)).toContain("heatmap");
  expect(chartTypesFor(defaultExplorerQuery())).not.toContain("heatmap");
  expect(chartTypesFor(defaultExplorerQuery())).toContain("stacked");
});
