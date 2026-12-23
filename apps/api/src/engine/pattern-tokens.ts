import { messageTokens } from "@loglane/receptors/processor/templates";
import type { InWorkspace, FilterLeaf, PatternTokensRequest, PatternTokensResult } from "@loglane/telemetry/query";
import { QueryRunner } from "./clients";
import type { EngineDeps } from "./run-query";
import { lakeFiltersSql } from "./filters";
import { LAKE_FROM, type LakeScope, lakeWhere } from "./lake-sql";
import { escapeRegex, type PatternField, type PatternFilter, patternFilter, WILDCARD } from "./patterns";

export type { PatternTokensRequest, PatternTokensResult };
import { toNumber } from "./mapping";
import { validateScope } from "./validate";

// What each placeholder of a pattern stood for. The template is not stored with its values, so a sample of the
// pattern's events is read and each message split the way ingest split it: its words line up with the
// pattern's, and each placeholder's value is the part of the word it replaced.

export const PATTERN_TOKEN_SAMPLE = 2000;
const VALUES_PER_TOKEN = 20;

const PLACEHOLDER = /<[^<>\s]+>/g;

type Slot = { word: number; regex: RegExp; placeholders: Array<{ position: number; placeholder: string }> };

// The pattern's words that hold placeholders, each with a regex that captures what its placeholders replaced.
export function tokenSlots(pattern: string): Slot[] {
  const slots: Slot[] = [];
  let position = 0;
  pattern.split(" ").forEach((word, index) => {
    const found = word.match(PLACEHOLDER);
    if (!found) return;
    const source = word.split(PLACEHOLDER).map(escapeRegex).join("(.*?)");
    slots.push({ word: index, regex: new RegExp(`^${source}$`), placeholders: found.map((placeholder) => ({ position: ++position, placeholder })) });
  });
  return slots;
}

// The values of one message's placeholders, by position, or null when the message does not line up.
export function tokenValues(pattern: string, slots: Slot[], message: string): Map<number, string> | null {
  const words = pattern.split(" ").length;
  const tokens = messageTokens(message);
  if (tokens.length < words) return null;
  const values = new Map<number, string>();
  for (const slot of slots) {
    const match = slot.regex.exec(tokens[slot.word]?.raw ?? "");
    if (!match) return null;
    for (const [index, item] of slot.placeholders.entries()) values.set(item.position, match[index + 1] ?? "");
  }
  return values;
}

// The filter that finds the events where one placeholder held one value: a regex on the message (or the
// error) that keeps the pattern's fixed words and lets the other placeholders be anything.
export function tokenValueFilter(pattern: string, field: PatternField, position: number, value: string): PatternFilter {
  let seen = 0;
  const words = pattern.split(" ").map((word) => {
    const literals = word.split(PLACEHOLDER).map(escapeRegex);
    const count = literals.length - 1;
    let out = literals[0] ?? "";
    for (let i = 0; i < count; i++) {
      seen++;
      out += (seen === position ? escapeRegex(value) : ".*?") + (literals[i + 1] ?? "");
    }
    return out;
  });
  return { key: field === "errorTemplate" ? "$metadata.error" : "$metadata.message", type: "string", operation: "regex", value: `^\\s*${words.join("\\s+")}` };
}

function p90(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(0.9 * sorted.length) - 1)] ?? null;
}

export function summarizeTokens(pattern: string, field: PatternField, rows: Array<{ text: string; durationMs: number | null }>): PatternTokensResult {
  const slots = tokenSlots(pattern);
  const counts = new Map<number, Map<string, { count: number; durations: number[] }>>();
  let matched = 0;
  for (const row of rows) {
    const values = tokenValues(pattern, slots, row.text);
    if (!values) continue;
    matched++;
    for (const [position, value] of values) {
      const byValue = counts.get(position) ?? new Map();
      counts.set(position, byValue);
      const entry = byValue.get(value) ?? { count: 0, durations: [] };
      entry.count++;
      if (row.durationMs !== null) entry.durations.push(row.durationMs);
      byValue.set(value, entry);
    }
  }
  const tokens = slots.flatMap((slot) =>
    slot.placeholders.map(({ position, placeholder }) => {
      const byValue = counts.get(position) ?? new Map<string, { count: number; durations: number[] }>();
      const values = [...byValue]
        .sort((a, b) => b[1].count - a[1].count || a[0].localeCompare(b[0]))
        .slice(0, VALUES_PER_TOKEN)
        .map(([value, entry]) => ({
          value,
          count: entry.count,
          ratio: matched ? entry.count / matched : 0,
          p90DurationMs: p90(entry.durations),
          filter: tokenValueFilter(pattern, field, position, value),
        }));
      return { position, placeholder, word: slot.word, distinct: byValue.size, values };
    }),
  );
  return { sampled: rows.length, matched, tokens };
}

export async function runPatternTokens(deps: EngineDeps, request: InWorkspace<PatternTokensRequest>, sample = PATTERN_TOKEN_SAMPLE): Promise<PatternTokensResult> {
  validateScope(request);
  const runner = new QueryRunner(deps.lake, deps.wae, false);
  const scope: LakeScope = {
    workspaceId: request.workspaceId,
    timeframe: request.timeframe,
    datasets: request.datasets,
    filters: request.filters,
    filterCombination: request.filterCombination,
    needle: request.needle,
  };
  const { pattern, field } = request;
  const filter = patternFilter({ pattern, field, templates: pattern.includes(WILDCARD) ? [] : [pattern] });
  const matchSql = lakeFiltersSql([filter as FilterLeaf]);
  const column = field === "errorTemplate" ? `"error"` : `"message"`;
  const rows = await runner.runLake(
    `SELECT ${column} AS "text", "durationMs"\nFROM ${LAKE_FROM}\nWHERE ${lakeWhere(scope, [...(matchSql ? [matchSql] : []), `${column} IS NOT NULL`])}\nORDER BY "timestamp" DESC\nLIMIT ${sample}`,
  );
  return summarizeTokens(
    pattern,
    field,
    rows.map((row) => ({ text: String(row.text ?? ""), durationMs: toNumber(row.durationMs) ?? null })),
  );
}
