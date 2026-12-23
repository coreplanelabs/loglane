import { CLIError, ExitCode } from "./errors";

const UNITS: Record<string, number> = { ms: 1, s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000, w: 604_800_000 };

/** "90s", "15m", "1.5h", "7d", "2w", or a bare number of milliseconds. */
export function parseDuration(value: string, flag = "duration"): number {
  const match = value.trim().match(/^(\d+(?:\.\d+)?)\s*(ms|s|m|h|d|w)?$/i);
  if (!match) throw new CLIError(`Invalid ${flag}: "${value}"`, ExitCode.USAGE, "Use a duration such as 30m, 1h, 24h or 7d");
  const ms = Number(match[1]) * (UNITS[(match[2] ?? "ms").toLowerCase()] ?? 1);
  if (!(ms > 0)) throw new CLIError(`Invalid ${flag}: "${value}"`, ExitCode.USAGE, "The duration must be more than zero");
  return Math.round(ms);
}

/** "now", epoch ms or seconds, an ISO date, or a duration ago ("2h", "2h ago", "-2h"). */
export function parseTime(value: string, now: number, flag = "time"): number {
  const raw = value.trim();
  if (raw === "now") return now;
  if (/^\d{12,}$/.test(raw)) return Number(raw);
  if (/^\d{9,11}$/.test(raw)) return Number(raw) * 1000;
  const ago = raw.match(/^-?\s*(\d+(?:\.\d+)?\s*(?:ms|s|m|h|d|w))(?:\s+ago)?$/i);
  if (ago) return now - parseDuration(ago[1] as string, flag);
  const parsed = Date.parse(raw);
  if (Number.isFinite(parsed)) return parsed;
  throw new CLIError(`Invalid ${flag}: "${value}"`, ExitCode.USAGE, "Use an ISO date (2026-12-01T10:00Z), epoch ms, or a duration ago such as 2h");
}

export type TimeRange = { kind: "relative"; ms: number } | { kind: "absolute"; from: number; to: number };

/** --last wins; otherwise --from (and --to, default now) give an absolute window; otherwise the default. */
export function rangeFromFlags(flags: { last?: string; from?: string; to?: string }, now: number, defaultMs = 3_600_000): TimeRange {
  if (flags.last && (flags.from || flags.to)) throw new CLIError("Pass either --last or --from/--to, not both", ExitCode.USAGE);
  if (flags.last) return { kind: "relative", ms: parseDuration(flags.last, "--last") };
  if (flags.from || flags.to) {
    const to = flags.to ? parseTime(flags.to, now, "--to") : now;
    const from = flags.from ? parseTime(flags.from, now, "--from") : to - defaultMs;
    if (from >= to) throw new CLIError("--from must be before --to", ExitCode.USAGE);
    return { kind: "absolute", from, to };
  }
  return { kind: "relative", ms: defaultMs };
}

export function windowOf(range: TimeRange, now: number): { from: number; to: number } {
  return range.kind === "absolute" ? { from: range.from, to: range.to } : { from: now - range.ms, to: now };
}
