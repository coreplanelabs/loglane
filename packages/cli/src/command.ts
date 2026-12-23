import type { Context } from "./context";

export type OptionType = "string" | "number" | "boolean" | "array";

export interface OptionDef {
  /** `--name <value>` takes a value, `--name` is a switch. */
  flag: string;
  description: string;
  type?: OptionType;
  short?: string;
}

export interface PositionalDef {
  name: string;
  description: string;
  required?: boolean;
  variadic?: boolean;
}

export interface Args {
  flags: Record<string, unknown>;
  positional: string[];
}

export interface Command {
  /** The words that select it, e.g. `alerts rules list`. */
  name: string;
  description: string;
  usage?: string;
  options?: OptionDef[];
  positional?: PositionalDef[];
  examples?: string[];
  /** `api` commands need a URL and an API key; the rest run without either. */
  auth?: "api" | "none";
  execute(ctx: Context, args: Args): Promise<void>;
}

export const GLOBAL_OPTIONS: OptionDef[] = [
  { flag: "--url <origin>", description: "Loglane web app origin (env LOGLANE_URL)" },
  { flag: "--profile <name>", description: "Profile in the config file (env LOGLANE_PROFILE)" },
  { flag: "--api-key <key>", description: "API key, llk_… (env LOGLANE_API_KEY)" },
  { flag: "--workspace <id|slug>", description: "Workspace to act in (env LOGLANE_WORKSPACE; default the key's own)" },
  { flag: "--json", description: "Print raw JSON (same as --output json)", type: "boolean" },
  { flag: "--output <format>", description: "text | json (default: text in a terminal, json when piped)" },
  { flag: "--timeout <seconds>", description: "Request timeout in seconds (default 60)", type: "number" },
  { flag: "--verbose", description: "Log HTTP requests to stderr", type: "boolean" },
  { flag: "--no-color", description: "Disable colors", type: "boolean" },
  { flag: "--help", description: "Show help", type: "boolean", short: "-h" },
];

export function flagName(flag: string): string {
  const match = flag.match(/--([a-z0-9-]+)/i);
  return match?.[1] ?? flag;
}

export function optionType(option: OptionDef): OptionType {
  return option.type ?? (option.flag.includes("<") || option.flag.includes("[") ? "string" : "boolean");
}
