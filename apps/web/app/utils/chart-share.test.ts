import { expect, test } from "bun:test";
import {
  barExportSeries,
  buildChartExport,
  buildChartLink,
  chartExportFilename,
  chartLinkUrl,
  decodeChartLink,
  encodeChartLink,
  fromBase64Url,
  lineExportSeries,
  pinnedPageUrl,
  pinRange,
  scatterExportSeries,
  slugify,
  toBase64Url,
} from "./chart-share";
import { defaultExplorerQuery, type ExplorerQuery } from "./telemetry/query";

const NOW = Date.UTC(2026, 11, 7, 10, 0, 0);
const HOUR = 3_600_000;

const query = (patch: Partial<ExplorerQuery> = {}): ExplorerQuery => ({ ...defaultExplorerQuery(), ...patch });

test("base64url round-trips unicode without padding or url-unsafe characters", () => {
  const text = 'p95 latency · "api" ✓ ??>>';
  const encoded = toBase64Url(text);
  expect(encoded).not.toMatch(/[+/=]/);
  expect(fromBase64Url(encoded)).toBe(text);
});

test("a relative range is pinned to the window it showed", () => {
  expect(pinRange({ kind: "relative", ms: HOUR }, NOW)).toEqual({ kind: "absolute", from: NOW - HOUR, to: NOW });
  const absolute = { kind: "absolute" as const, from: 1, to: 2 };
  expect(pinRange(absolute, NOW)).toBe(absolute);
});

test("a chart link round-trips with an absolute range", () => {
  const link = buildChartLink({ title: "  p95 latency of api ", query: query({ range: { kind: "relative", ms: HOUR } }), kind: "timeseries", markers: false }, NOW);
  expect(link.title).toBe("p95 latency of api");
  expect(link.query.range).toEqual({ kind: "absolute", from: NOW - HOUR, to: NOW });
  const decoded = decodeChartLink(encodeChartLink(link));
  expect(decoded).toEqual(link);
  expect(chartLinkUrl("https://app.example", link)).toBe(`https://app.example/chart?c=${encodeChartLink(link)}`);
});

test("markers default to shown", () => {
  expect(buildChartLink({ query: query(), kind: "bars" }, NOW).markers).toBe(true);
  expect(decodeChartLink(toBase64Url(JSON.stringify({ v: 1, title: "x", query: query(), kind: "scatter" })))?.markers).toBe(true);
});

test("bad links decode to null", () => {
  expect(decodeChartLink(undefined)).toBeNull();
  expect(decodeChartLink("")).toBeNull();
  expect(decodeChartLink("not base64 json!")).toBeNull();
  expect(decodeChartLink(toBase64Url("[1,2]"))).toBeNull();
  expect(decodeChartLink(toBase64Url(JSON.stringify({ v: 2, title: "x", query: query(), kind: "bars" })))).toBeNull();
  expect(decodeChartLink(toBase64Url(JSON.stringify({ v: 1, title: "x", query: query(), kind: "pie" })))).toBeNull();
  expect(decodeChartLink(toBase64Url(JSON.stringify({ v: 1, title: "x", kind: "bars" })))).toBeNull();
});

test("the query inside a link is sanitised", () => {
  const decoded = decodeChartLink(toBase64Url(JSON.stringify({ v: 1, title: 7, query: { view: "nope", filters: "x" }, kind: "bars" })));
  expect(decoded?.title).toBe("");
  expect(decoded?.query.view).toBe(defaultExplorerQuery().view);
  expect(decoded?.query.filters).toEqual([]);
});

test("a page url with a relative range is pinned, other params kept", () => {
  expect(pinnedPageUrl("https://app.example/health?last=3600000&tab=x", NOW)).toBe(`https://app.example/health?tab=x&from=${NOW - HOUR}&to=${NOW}`);
  expect(pinnedPageUrl("https://app.example/health?from=1&to=2", NOW)).toBe("https://app.example/health?from=1&to=2");
  expect(pinnedPageUrl("https://app.example/health", NOW)).toBe("https://app.example/health");
});

test("file names are a slug of the title and the window", () => {
  expect(slugify("p95 latency (api) / Café")).toBe("p95-latency-api-cafe");
  expect(slugify("  ")).toBe("chart");
  expect(chartExportFilename("Requests / min", NOW - HOUR, NOW, "png")).toBe("requests-min-2026-12-07T09-00-00Z-2026-12-07T10-00-00Z.png");
});

test("line series carry a value per bucket", () => {
  const series = lineExportSeries(
    ["a", "b"],
    [
      { time: NOW - HOUR, values: [1, undefined] },
      { time: NOW, values: [2, 3] },
    ],
  );
  expect(series).toEqual([
    {
      name: "a",
      points: [
        { time: new Date(NOW - HOUR).toISOString(), value: 1 },
        { time: new Date(NOW).toISOString(), value: 2 },
      ],
    },
    {
      name: "b",
      points: [
        { time: new Date(NOW - HOUR).toISOString(), value: null },
        { time: new Date(NOW).toISOString(), value: 3 },
      ],
    },
  ]);
});

test("bar series fill missing categories with zero and add bucket times", () => {
  const series = barExportSeries([{ name: "Count", data: [{ x: "09:00", y: 4 }] }], ["09:00", "09:30"], [NOW - HOUR, NOW - HOUR / 2]);
  expect(series[0]?.points).toEqual([
    { x: "09:00", time: new Date(NOW - HOUR).toISOString(), value: 4 },
    { x: "09:30", time: new Date(NOW - HOUR / 2).toISOString(), value: 0 },
  ]);
  expect(barExportSeries([{ name: "c", data: [] }], ["a"])[0]?.points).toEqual([{ x: "a", value: 0 }]);
});

test("scatter series split successes and failures", () => {
  const series = scatterExportSeries([
    { x: NOW, y: 12, failed: false, traceId: "t1" },
    { x: NOW, y: 40, failed: true, traceId: "t2" },
  ]);
  expect(series.map((s) => [s.name, s.points.map((p) => p.traceId)])).toEqual([
    ["Success", ["t1"]],
    ["Failure", ["t2"]],
  ]);
});

test("the export holds title, iso range, query only when given, and series", () => {
  const data = { kind: "bars" as const, from: NOW - HOUR, to: NOW, series: [] };
  expect(buildChartExport("Events", data)).toEqual({
    title: "Events",
    kind: "bars",
    range: { from: new Date(NOW - HOUR).toISOString(), to: new Date(NOW).toISOString() },
    series: [],
  });
  expect(buildChartExport("Events", data, query()).query).toEqual(query());
});
