import { expect, test } from "bun:test";
import type { Marker } from "./markers-types";
import {
  commitUrl,
  compareUrl,
  distinctValues,
  impactStats,
  impactWindows,
  inFollowUp,
  markerCurlSnippet,
  markerGithubActionsSnippet,
  markerStatusMeta,
  metricDelta,
  offsetLabel,
  refUrl,
  repositoryWebUrl,
  shortSha,
  exploreAroundMarker,
  formatSpan,
  fromUtcInput,
  markerInWindow,
  markersForService,
  markersWindowKey,
  placeMarkers,
  placeMarkersOnBuckets,
  toUtcInput,
  windowAroundMarker,
} from "./markers-types";

const marker = (patch: Partial<Marker>): Marker => ({
  id: "mrk_1",
  name: "Deploy",
  description: null,
  type: "deployment",
  url: null,
  service: null,
  startTime: 1_000,
  endTime: null,
  metadata: null,
  environment: null,
  release: null,
  repository: null,
  commit: null,
  ref: null,
  author: null,
  source: null,
  status: null,
  tags: [],
  createdBy: "ui",
  createdAt: 0,
  updatedAt: 0,
  version: 1,
  ...patch,
});

test("a marker is in a window when a point falls in it or a range overlaps it", () => {
  expect(markerInWindow(marker({ startTime: 50 }), 0, 100)).toBe(true);
  expect(markerInWindow(marker({ startTime: 150 }), 0, 100)).toBe(false);
  expect(markerInWindow(marker({ startTime: -50, endTime: 10 }), 0, 100)).toBe(true);
  expect(markerInWindow(marker({ startTime: -50, endTime: 200 }), 0, 100)).toBe(true);
  expect(markerInWindow(marker({ startTime: -50, endTime: -10 }), 0, 100)).toBe(false);
});

test("markers are placed in pixels on the plot, ranges clipped, the last bucket allowed at the edge", () => {
  const placed = placeMarkers(
    [marker({ id: "a", startTime: 50 }), marker({ id: "b", startTime: -50, endTime: 25 }), marker({ id: "c", startTime: 105 }), marker({ id: "d", startTime: 500 })],
    0,
    100,
    40,
    200,
    10,
  );
  expect(placed.map((p) => [p.marker.id, p.x, p.width])).toEqual([
    ["a", 140, 0],
    ["b", 40, 50],
    ["c", 240, 0],
  ]);
  expect(placeMarkers([marker({})], 0, 0, 0, 100)).toEqual([]);
});

test("a service's charts show its markers and those naming no service", () => {
  const list = [marker({ id: "a", service: "api" }), marker({ id: "b", service: "web" }), marker({ id: "c" })];
  expect(markersForService(list, "api").map((m) => m.id)).toEqual(["a", "c"]);
  expect(distinctValues(list, "service")).toEqual(["api", "web"]);
});

test("the window around a marker pads a point by 15 minutes and a range by a fifth", () => {
  expect(windowAroundMarker(marker({ startTime: 3_600_000 }))).toEqual({ from: 2_700_000, to: 4_500_000 });
  expect(windowAroundMarker(marker({ startTime: 0, endTime: 10 * 3_600_000 }))).toEqual({ from: -2 * 3_600_000, to: 12 * 3_600_000 });
  expect(exploreAroundMarker(marker({ service: "api" })).path).toBe("/explore");
});

test("window keys round outward so nearby windows share a request", () => {
  expect(markersWindowKey(12_345, 3_612_345)).toEqual({ from: 10_000, to: 3_620_000, key: "10000:3620000" });
  expect(markersWindowKey(12_999, 3_612_001).key).toBe(markersWindowKey(12_345, 3_612_345).key);
});

test("UTC inputs round-trip", () => {
  const ms = Date.UTC(2026, 11, 7, 13, 36, 23);
  expect(toUtcInput(ms)).toBe("2026-12-07T13:36:23");
  expect(fromUtcInput("2026-12-07T13:36:23")).toBe(ms);
  expect(fromUtcInput("2026-12-07T13:36")).toBe(ms - 23_000);
  expect(fromUtcInput("")).toBeNull();
  expect(fromUtcInput("nope")).toBeNull();
});

test("markers on a bar chart map time to the buckets, a bucket's start at its bar's left edge", () => {
  // Three buckets of 10 from 0, bars centred at 100, 200 and 300 px: a bar is 100 px wide.
  const placed = placeMarkersOnBuckets(
    [marker({ id: "a", startTime: 0 }), marker({ id: "b", startTime: 15 }), marker({ id: "c", startTime: 10, endTime: 20 }), marker({ id: "d", startTime: 40 })],
    [0, 10, 20],
    10,
    100,
    200,
  );
  expect(placed.map((p) => [p.marker.id, p.x, p.width])).toEqual([
    ["a", 50, 0],
    ["b", 200, 0],
    ["c", 150, 100],
  ]);
  expect(placeMarkersOnBuckets([marker({})], [0], 10, 0, 100)).toEqual([]);
});

test("repositories become browsable URLs: owner/repo is GitHub, remotes become https", () => {
  expect(repositoryWebUrl("acme/api")).toBe("https://github.com/acme/api");
  expect(repositoryWebUrl("https://gitlab.com/acme/group/api.git")).toBe("https://gitlab.com/acme/group/api");
  expect(repositoryWebUrl("git@github.com:acme/api.git")).toBe("https://github.com/acme/api");
  expect(repositoryWebUrl("https://github.com/acme/api/")).toBe("https://github.com/acme/api");
  expect(repositoryWebUrl("api")).toBeNull();
  expect(repositoryWebUrl(null)).toBeNull();
});

test("commit, ref and compare links follow the forge's URL shapes", () => {
  expect(commitUrl("acme/api", "abc123")).toBe("https://github.com/acme/api/commit/abc123");
  expect(commitUrl("https://gitlab.com/acme/api", "abc123")).toBe("https://gitlab.com/acme/api/-/commit/abc123");
  expect(commitUrl("https://bitbucket.org/acme/api", "abc")).toBe("https://bitbucket.org/acme/api/commits/abc");
  expect(commitUrl("https://git.example.com/acme/api", "abc")).toBeNull();
  expect(commitUrl("acme/api", null)).toBeNull();
  expect(refUrl("acme/api", "feature/x")).toBe("https://github.com/acme/api/tree/feature/x");
  expect(compareUrl("acme/api", "aaa", "bbb")).toBe("https://github.com/acme/api/compare/aaa...bbb");
  expect(compareUrl("https://gitlab.example.org/acme/api", "aaa", "bbb")).toBe("https://gitlab.example.org/acme/api/-/compare/aaa...bbb");
  expect(compareUrl("https://bitbucket.org/acme/api", "aaa", "bbb")).toBeNull();
  expect(compareUrl("acme/api", "aaa", "aaa")).toBeNull();
  expect(compareUrl("acme/api", null, "bbb")).toBeNull();
});

test("full SHAs are shortened, other refs kept", () => {
  expect(shortSha("4f2a9c1e8b7d6a5f4e3d2c1b0a9f8e7d6c5b4a39")).toBe("4f2a9c1");
  expect(shortSha("4f2a9c1")).toBe("4f2a9c1");
  expect(shortSha("v1.2.3")).toBe("v1.2.3");
});

test("impact compares the half hour before with the half hour after, cut at now", () => {
  const half = 30 * 60_000;
  expect(impactWindows(marker({ startTime: 10 * half }), 100 * half)).toEqual({ before: { from: 9 * half, to: 10 * half }, after: { from: 10 * half, to: 11 * half } });
  // After a range ends, and only up to now.
  expect(impactWindows(marker({ startTime: 10 * half, endTime: 12 * half }), 12 * half + 1000).after).toEqual({ from: 12 * half, to: 12 * half + 1000 });
  expect(impactWindows(marker({ startTime: 10 * half, endTime: 12 * half }), 11 * half).after).toBeNull();
});

test("deltas are coloured by which way is worse", () => {
  expect(metricDelta(100, 150, { kind: "relative", worseWhen: "up" })).toEqual({ label: "+50%", tone: "worse" });
  expect(metricDelta(100, 80, { kind: "relative", worseWhen: "up" })).toEqual({ label: "−20%", tone: "better" });
  expect(metricDelta(100, 102, { kind: "relative", worseWhen: "up" })).toEqual({ label: "+2.0%", tone: "same" });
  expect(metricDelta(100, 50, { kind: "relative", worseWhen: "none" })).toEqual({ label: "−50%", tone: "neutral" });
  expect(metricDelta(0.01, 0.05, { kind: "points", worseWhen: "up" })).toEqual({ label: "+4.0 pp", tone: "worse" });
  expect(metricDelta(0.2, 0.05, { kind: "points", worseWhen: "up" })).toEqual({ label: "−15 pp", tone: "better" });
  expect(metricDelta(0.01, 0.0105, { kind: "points", worseWhen: "up" }).tone).toBe("same");
  expect(metricDelta(0, 20, { kind: "relative", worseWhen: "up" })).toEqual({ label: "new", tone: "worse" });
  expect(metricDelta(null, 20, { kind: "relative", worseWhen: "up" })).toEqual({ label: "—", tone: "neutral" });
});

test("the follow-up window runs from the start to six hours after the end", () => {
  const point = marker({ startTime: 1_000 });
  expect(inFollowUp(point, 999)).toBe(false);
  expect(inFollowUp(point, 1_000 + 6 * 3_600_000)).toBe(true);
  expect(inFollowUp(marker({ startTime: 1_000, endTime: 5_000 }), 5_000 + 6 * 3_600_000)).toBe(true);
  expect(inFollowUp(point, 1_001 + 6 * 3_600_000)).toBe(false);
});

test("statuses read as coloured words, and the CI snippets send the release fields", () => {
  expect(markerStatusMeta("failed")).toMatchObject({ label: "Failed", class: "text-(--ui-error)" });
  expect(markerStatusMeta("succeeded")?.class).toBe("text-(--ui-success)");
  expect(markerStatusMeta(null)).toBeNull();
  expect(markerCurlSnippet("https://logs.example.com")).toContain('"environment": "production"');
  expect(markerGithubActionsSnippet("https://logs.example.com")).toContain('"commit": "$GITHUB_SHA"');
});

test("impact stats sum the services' requests and errors and keep the slowest p95", () => {
  expect(impactStats([{ requests: 300, errors: 3, p90: 120 }], 30 * 60_000)).toEqual({ requests: 300, perMinute: 10, errorRate: 0.01, p90: 120 });
  expect(
    impactStats(
      [
        { requests: 100, errors: 10, p90: 50 },
        { requests: 100, errors: 0, p90: null },
        { requests: 0, errors: 0, p90: 900 },
      ],
      60_000,
    ),
  ).toEqual({
    requests: 200,
    perMinute: 200,
    errorRate: 0.05,
    p90: 900,
  });
  expect(impactStats([], 60_000)).toEqual({ requests: 0, perMinute: 0, errorRate: 0, p90: null });
});

test("spans read as people say them, offsets carry a sign", () => {
  expect(formatSpan(45_000)).toBe("45s");
  expect(formatSpan(12 * 60_000)).toBe("12m");
  expect(formatSpan(3 * 3_600_000 + 20 * 60_000)).toBe("3h 20m");
  expect(formatSpan(2 * 3_600_000)).toBe("2h");
  expect(formatSpan(2 * 86_400_000 + 4 * 3_600_000)).toBe("2d 4h");
  expect(offsetLabel(5 * 60_000)).toBe("+5m");
  expect(offsetLabel(-5 * 60_000)).toBe("−5m");
});
