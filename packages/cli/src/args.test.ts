import { expect, test } from "bun:test";
import { list, parseArgs, splitCommandPath } from "./args";
import { GLOBAL_OPTIONS, type OptionDef } from "./command";
import { type CLIError, ExitCode } from "./errors";

const options: OptionDef[] = [
  { flag: "--name <name>", description: "" },
  { flag: "--limit <n>", description: "", type: "number" },
  { flag: "--filter <expr>", description: "", type: "array" },
  { flag: "--no-browser", description: "", type: "boolean" },
];

test("parses values, numbers, repeatable flags, switches and positionals", () => {
  const args = parseArgs(["abc", "--name", "x", "--limit=5", "--filter", "a = 1", "--filter", "b > 2", "--no-browser", "--", "--literal"], options);
  expect(args.positional).toEqual(["abc", "--literal"]);
  expect(args.flags).toEqual({ name: "x", limit: 5, filter: ["a = 1", "b > 2"], noBrowser: true });
  expect(list(args, "filter")).toHaveLength(2);
});

test("negative numbers are values, and unknown flags are usage errors", () => {
  expect(parseArgs(["--limit", "-3"], options).flags.limit).toBe(-3);
  const error = (() => {
    try {
      parseArgs(["--nope"], options);
    } catch (e) {
      return e as CLIError;
    }
  })();
  expect(error?.exitCode).toBe(ExitCode.USAGE);
  expect(() => parseArgs(["--limit", "many"], options)).toThrow("takes a number");
  expect(() => parseArgs(["--name"], options)).toThrow("needs a value");
});

test("the command path skips global flags and stops at the first non-command word", () => {
  const tree: Record<string, string[]> = { "": ["alerts", "markers"], alerts: ["rules"], "alerts rules": ["get"] };
  const hasChild = (path: string[], word: string) => (tree[path.join(" ")] ?? []).includes(word);
  expect(splitCommandPath(["--profile", "prod", "alerts", "--json", "rules", "get", "alr_1"], hasChild, GLOBAL_OPTIONS)).toEqual({
    path: ["alerts", "rules", "get"],
    rest: ["--profile", "prod", "--json", "alr_1"],
  });
  // A command flag ends the path, so its value is never mistaken for a subcommand.
  expect(splitCommandPath(["markers", "--name", "alerts"], hasChild, GLOBAL_OPTIONS).path).toEqual(["markers"]);
});
