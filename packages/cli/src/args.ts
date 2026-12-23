import { type Args, flagName, type OptionDef, type OptionType, optionType } from "./command";
import { CLIError, ExitCode } from "./errors";

type Entry = { name: string; type: OptionType };

function schemaOf(options: OptionDef[]): Map<string, Entry> {
  const schema = new Map<string, Entry>();
  for (const option of options) {
    const entry = { name: flagName(option.flag), type: optionType(option) };
    schema.set(`--${entry.name}`, entry);
    if (option.short) schema.set(option.short, entry);
  }
  return schema;
}

export const camel = (name: string) => name.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());

const looksLikeValue = (token: string | undefined) => token !== undefined && (!token.startsWith("-") || /^-\d/.test(token) || token === "-");

/**
 * Walks the leading words of argv down the command tree. Global flags may sit anywhere; the first word that is not
 * a child, or the first command flag, ends the command path. Returns the words matched and argv without them.
 */
export function splitCommandPath(argv: string[], hasChild: (path: string[], word: string) => boolean, globalOptions: OptionDef[]): { path: string[]; rest: string[] } {
  const schema = schemaOf(globalOptions);
  const path: string[] = [];
  const consumed = new Set<number>();
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i] as string;
    if (token === "--") break;
    if (token.startsWith("-") && token !== "-") {
      const entry = schema.get(token.split("=")[0] as string);
      if (!entry) break;
      if (entry.type !== "boolean" && !token.includes("=")) i++;
      continue;
    }
    if (!hasChild(path, token)) break;
    path.push(token);
    consumed.add(i);
  }
  return { path, rest: argv.filter((_, i) => !consumed.has(i)) };
}

export function parseArgs(argv: string[], options: OptionDef[]): Args {
  const schema = schemaOf(options);
  const flags: Record<string, unknown> = {};
  const positional: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i] as string;
    if (token === "--") {
      positional.push(...argv.slice(i + 1));
      break;
    }
    if (!token.startsWith("-") || token === "-" || /^-\d/.test(token)) {
      positional.push(token);
      continue;
    }
    const eq = token.indexOf("=");
    const name = eq > 0 ? token.slice(0, eq) : token;
    const entry = schema.get(name);
    if (!entry) throw new CLIError(`Unknown flag: ${name}`, ExitCode.USAGE, "Add --help to the command to see its flags");
    const key = camel(entry.name);
    if (entry.type === "boolean") {
      if (eq > 0) flags[key] = !["false", "0", "no"].includes(token.slice(eq + 1));
      else flags[key] = true;
      continue;
    }
    let value: string;
    if (eq > 0) value = token.slice(eq + 1);
    else {
      const next = argv[i + 1];
      if (!looksLikeValue(next)) throw new CLIError(`Flag ${name} needs a value`, ExitCode.USAGE);
      value = next as string;
      i++;
    }
    if (entry.type === "number") {
      const number = Number(value);
      if (value.trim() === "" || !Number.isFinite(number)) throw new CLIError(`Flag ${name} takes a number, got "${value}"`, ExitCode.USAGE);
      flags[key] = number;
    } else if (entry.type === "array") {
      const list = (flags[key] as string[] | undefined) ?? [];
      list.push(value);
      flags[key] = list;
    } else flags[key] = value;
  }
  return { flags, positional };
}

// ---------- accessors ----------

export function str(args: Args, key: string): string | undefined {
  const value = args.flags[key];
  return typeof value === "string" ? value : undefined;
}

export function num(args: Args, key: string): number | undefined {
  const value = args.flags[key];
  return typeof value === "number" ? value : undefined;
}

export function bool(args: Args, key: string): boolean {
  return args.flags[key] === true;
}

export function list(args: Args, key: string): string[] {
  const value = args.flags[key];
  return Array.isArray(value) ? (value as string[]) : typeof value === "string" ? [value] : [];
}

/** A pair of switches such as --enable / --disable: true, false, or undefined when neither is given. */
export function toggle(args: Args, on: string, off: string): boolean | undefined {
  if (bool(args, on) && bool(args, off)) throw new CLIError(`Pass either --${on} or --${off}, not both`, ExitCode.USAGE);
  if (bool(args, on)) return true;
  if (bool(args, off)) return false;
  return undefined;
}

export function positional(args: Args, index: number, name: string): string {
  const value = args.positional[index];
  if (value === undefined || value === "") throw new CLIError(`Missing argument <${name}>`, ExitCode.USAGE, "Add --help to the command for usage");
  return value;
}

export function requireFlag(args: Args, key: string, flag: string): string {
  const value = str(args, key);
  if (value === undefined || value.trim() === "") throw new CLIError(`Missing ${flag}`, ExitCode.USAGE, "Add --help to the command for usage");
  return value;
}

export function oneOf<T extends string>(value: string | undefined, allowed: readonly T[], flag: string): T | undefined {
  if (value === undefined) return undefined;
  if (!allowed.includes(value as T)) throw new CLIError(`Invalid ${flag}: "${value}"`, ExitCode.USAGE, `Use one of: ${allowed.join(", ")}`);
  return value as T;
}
export type { Args };
