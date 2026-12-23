// Merges message templates that still differ in a word, after the lake has counted them. Ingest masks the
// values it can recognise (numbers, ids, addresses, quoted text); a variable word such as a user name
// leaves `User alice logged in` and `User bob logged in` as two templates. Here, over the few hundred most
// frequent templates rather than over events, templates of the same length whose words mostly agree
// become one pattern with `<*>` where they differ, in the way the Drain log parser groups lines.

export type PatternField = "messageTemplate" | "errorTemplate";
export type TemplateCount = { template: string; field: PatternField; service: string | null; count: number };
export type MergedPattern = { pattern: string; field: PatternField; service: string | null; count: number; templates: string[] };

export const WILDCARD = "<*>";
// The share of positions that must hold the same word for two templates to merge.
const SIMILARITY = 0.6;

const isPlaceholder = (token: string) => token.startsWith("<") && token.endsWith(">");

type Cluster = { tokens: string[]; field: PatternField; service: string | null; count: number; templates: string[] };

export function mergeTemplates(rows: TemplateCount[]): MergedPattern[] {
  const groups = new Map<string, Cluster[]>();
  const clusters: Cluster[] = [];
  // The most frequent template of a pattern seeds it, so its words win where the others disagree.
  const ordered = [...rows].sort((a, b) => b.count - a.count);
  for (const row of ordered) {
    const tokens = row.template.split(" ");
    // Only templates with the same field, service, length and first word can merge: the first word of a
    // message is rarely a value, and comparing within these groups keeps the pass small.
    const first = tokens[0] ?? "";
    const key = JSON.stringify([row.field, row.service, tokens.length, isPlaceholder(first) ? "" : first]);
    const candidates = groups.get(key) ?? [];
    const match = candidates.find((cluster) => similar(cluster.tokens, tokens));
    if (match) {
      for (let i = 0; i < tokens.length; i++) match.tokens[i] = mergedToken(match.tokens[i] as string, tokens[i] as string);
      match.count += row.count;
      match.templates.push(row.template);
      continue;
    }
    const cluster: Cluster = { tokens, field: row.field, service: row.service, count: row.count, templates: [row.template] };
    candidates.push(cluster);
    groups.set(key, candidates);
    clusters.push(cluster);
  }
  return clusters
    .map((cluster) => ({ pattern: cluster.tokens.join(" "), field: cluster.field, service: cluster.service, count: cluster.count, templates: cluster.templates }))
    .sort((a, b) => b.count - a.count);
}

// Two words at one position: the word if they agree, otherwise a wildcard that keeps a shared `key=`, so
// `user=alice` and `user=bob` become `user=<*>`.
function mergedToken(current: string, token: string): string {
  if (current === token || covers(current, token)) return current;
  const key = keyOf(current);
  return key !== null && key === keyOf(token) ? `${key}=${WILDCARD}` : WILDCARD;
}

function keyOf(token: string): string | null {
  const equals = token.indexOf("=");
  return equals > 0 ? token.slice(0, equals) : null;
}

// Whether a pattern's word stands for the token: `<*>` for any word, `key=<*>` for any value of that key.
function covers(word: string, token: string): boolean {
  if (word === WILDCARD) return true;
  return word.endsWith(`=${WILDCARD}`) && token.startsWith(word.slice(0, -WILDCARD.length));
}

// Positions that hold the same word, or a wildcard the pattern already has, count as agreeing. A pattern
// must keep at least one word that is not a placeholder, so two templates made only of values never merge.
function similar(pattern: string[], tokens: string[]): boolean {
  if (pattern.length !== tokens.length) return false;
  let same = 0;
  let words = 0;
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i] as string;
    if (pattern[i] === token || covers(pattern[i] as string, token)) {
      same++;
      if (pattern[i] === token && !isPlaceholder(token)) words++;
    }
  }
  return words > 0 && same / tokens.length >= SIMILARITY;
}

// Escapes regex metacharacters only: the lake's regex engine rejects an escaped letter or bracket such as `\<`.
export const escapeRegex = (text: string) => text.replace(/[\\.+*?()|[\]{}^$]/g, "\\$&");

export type PatternFilter = { key: string; type: "string"; operation: "eq" | "regex"; value: string };

// The filter that finds a pattern's events: its column equal to the template, or for a merged pattern an
// anchored regex where each `<*>` is one word or one value. Only regex metacharacters are escaped: the lake's regex
// engine rejects an escaped letter or bracket such as `\<`.
export function patternFilter(pattern: Pick<MergedPattern, "pattern" | "field" | "templates">): PatternFilter {
  const key = `$metadata.${pattern.field}`;
  if (pattern.templates.length === 1 && !pattern.pattern.includes(WILDCARD)) return { key, type: "string", operation: "eq", value: pattern.pattern };
  const words = pattern.pattern.split(" ").map((word) => word.split(WILDCARD).map(escapeRegex).join("\\S+"));
  return { key, type: "string", operation: "regex", value: `^${words.join(" ")}$` };
}
