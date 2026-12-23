import { expect, mock, test } from "bun:test";
import * as hegel from "@hegeldev/hegel";
import * as gs from "@hegeldev/hegel/generators";

mock.module("@loglane/core/logger", () => ({ error: mock(), info: mock(), warn: mock() }));
const { parseMixedJsonMessage, tryParseLambdaMessage } = await import("./serverless");
const { parseTimestamp, sanitiseLog, tryParseMessage } = await import("./syslog");

const NOW = 1_764_700_000_000;
// Lines that open like a format the parsers know, so the random part reaches past the first check.
const lines = gs
  .tuples(gs.sampledFrom(["", "START ", "END ", "REPORT ", "INIT_START ", "{", '{"level":', "1.2.3.4 - - [", "2026-01-02 03:04:05 +0000 [info]: "]), gs.text())
  .map(([start, rest]) => start + rest);

test("no log line makes a parser throw", () =>
  hegel.test((tc) => {
    const line = tc.draw(lines);
    expect(typeof tryParseLambdaMessage(line)).toBe("object");
    expect(typeof sanitiseLog({ message: line })).toBe("object");
    tryParseMessage(line, NOW);
  }));

test("a parsed log line always has a usable timestamp", () =>
  hegel.test((tc) => {
    const timestamp = tc.draw(gs.oneOf<unknown>(gs.text(), gs.integers(), gs.booleans(), gs.none()));
    const line = tc.draw(gs.oneOf(lines, gs.just(JSON.stringify({ message: "hello", timestamp }))));
    expect(Number.isFinite(tryParseMessage(line, NOW).timestamp)).toBe(true);
    expect(Number.isFinite(parseTimestamp(timestamp, NOW))).toBe(true);
  }));

test("text without braces stays whole", () =>
  hegel.test((tc) => {
    const message = tc.draw(gs.text({ excludeCharacters: "{}" }));
    expect(parseMixedJsonMessage(message)).toEqual({ message });
  }));

test("the JSON at the end of a line comes out as data", () =>
  hegel.test((tc) => {
    const userId = tc.draw(gs.integers());
    const text = tc.draw(gs.fromRegex("[a-z]{1,10}( [a-z]{1,10}){0,3}", { fullmatch: true }));
    expect(parseMixedJsonMessage(`${text}: ${JSON.stringify({ userId })}`)).toEqual({ message: text, data: { userId } });
  }));
