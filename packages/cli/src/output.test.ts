import { expect, test } from "bun:test";
import { spanTree } from "./commands/telemetry";
import { formatDateTime, formatDuration, formatRelative, isTimestamp, renderKeyValue, renderTable } from "./output";

const NOW = Date.UTC(2026, 11, 7, 12, 0, 0);

test("tables pad columns, upper-case headers and right-align numbers", () => {
  const out = renderTable(
    [
      { id: "a", n: 5 },
      { id: "bbbb", n: 12345 },
    ],
    [
      { header: "Id", value: (r) => r.id },
      { header: "N", value: (r) => r.n, align: "right" },
    ],
  );
  expect(out).toBe("ID        N\na         5\nbbbb  12345\n");
});

test("timestamps render readably, durations and relative times are short", () => {
  expect(formatDateTime(Date.UTC(2026, 0, 2, 3, 4, 5, 6), { utc: true, millis: true })).toBe("2026-01-02 03:04:05.006");
  expect(formatRelative(NOW - 3 * 60_000, NOW)).toBe("3m ago");
  expect(formatRelative(NOW + 2 * 3_600_000, NOW)).toBe("in 2h");
  expect(formatDuration(1234)).toBe("1.2s");
  expect(formatDuration(12.34)).toBe("12.3ms");
  expect(isTimestamp("createdAt", NOW)).toBe(true);
  expect(isTimestamp("traceDurationMs", 1500)).toBe(false);
  expect(isTimestamp("count", NOW)).toBe(false);
});

test("key-value output nests objects and dates the *At fields", () => {
  const out = renderKeyValue({ id: "q_1", createdAt: NOW - 60_000, config: { to: ["a@x.com", "b@x.com"] }, empty: [] }, NOW);
  expect(out).toContain(`createdAt  ${formatDateTime(NOW - 60_000)} (1m ago)`);
  expect(out).toContain("config:\n  to  a@x.com, b@x.com");
  expect(out).toContain("empty      []");
});

test("a trace renders parent-first with logs under their span", () => {
  const ev = (type: string, spanId: string, parentSpanId: string | undefined, startTime: number, name: string) => ({
    $metadata: { type, spanId, parentSpanId, startTime, spanName: name, message: name },
    timestamp: startTime,
    dataset: "d",
    source: {},
  });
  const rows = spanTree([ev("span", "c", "b", 3, "child"), ev("log", "b", undefined, 4, "log line"), ev("span", "a", undefined, 1, "root"), ev("span", "b", "a", 2, "mid")]);
  expect(rows.map((r) => [r.span.$metadata.spanName, r.depth])).toEqual([
    ["root", 0],
    ["mid", 1],
    ["child", 2],
    ["log line", 2],
  ]);
});
