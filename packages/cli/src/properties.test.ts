import { expect, test } from "bun:test";
import * as hegel from "@hegeldev/hegel";
import * as gs from "@hegeldev/hegel/generators";
import { CLIError } from "./errors";
import { parseCalculation, parseFilter, parseGroupBy } from "./query";
import { parseDuration, parseTime } from "./time";

const NOW = 1_764_700_000_000;
const keys = gs.fromRegex("[a-z$][a-zA-Z0-9_.]{0,20}", { fullmatch: true });

test("every parser returns a value or a CLIError", () =>
  hegel.test((tc) => {
    const input = tc.draw(gs.text());
    for (const parse of [parseFilter, parseCalculation, parseGroupBy, parseDuration, (text: string) => parseTime(text, NOW)]) {
      try {
        parse(input);
      } catch (error) {
        expect(error).toBeInstanceOf(CLIError);
      }
    }
  }));

test("a filter keeps its key, operator and value", () =>
  hegel.test((tc) => {
    const key = tc.draw(keys, "key");
    const [symbol, operation] = tc.draw(
      gs.sampledFrom([
        ["=", "eq"],
        ["!=", "neq"],
        ["~", "includes"],
        ["!~", "not_includes"],
      ] as const),
      "operator",
    );
    const value = tc.draw(gs.fromRegex("[a-zA-Z0-9]([a-zA-Z0-9 =<>~!:.]{0,20}[a-zA-Z0-9])?", { fullmatch: true }), "value");
    expect(parseFilter(`${key} ${symbol} ${value}`)).toMatchObject({ key, operation, value });
    expect(parseFilter(`${key}${symbol}${value}`)).toMatchObject({ key, operation, value });
  }));

test("a duration in any unit is that many milliseconds", () =>
  hegel.test((tc) => {
    const count = tc.draw(gs.integers({ minValue: 1, maxValue: 10_000 }));
    const [unit, ms] = tc.draw(
      gs.sampledFrom([
        ["ms", 1],
        ["s", 1000],
        ["m", 60_000],
        ["h", 3_600_000],
        ["d", 86_400_000],
        ["w", 604_800_000],
      ] as const),
    );
    expect(parseDuration(`${count}${unit}`)).toBe(count * ms);
    expect(parseTime(`${count}${unit} ago`, NOW)).toBe(NOW - count * ms);
  }));
