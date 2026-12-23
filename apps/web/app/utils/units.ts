// Splits a formatted number into the parts people read as the number and the parts that are its unit, so a
// unit can be drawn quieter than the figure: "214ms" -> 214 | ms, "3.8/min" -> 3.8 | /min, "1.2k/min" ->
// 1.2k | /min, "3h 20m" -> 3 | h | 20 | m, "<0.1%" -> < | 0.1 | %. Text with no digits is a single
// figure part ("–", "no data"), drawn as it is.
export interface UnitPart {
  text: string;
  unit: boolean;
}

const FIGURE = /[-−]?\d+(?:[.,]\d+)*(?:e[-+]?\d+)?[kMB]?(?![a-zA-Z])|[-−]?\d+(?:[.,]\d+)*(?:e[-+]?\d+)?/g;

export function splitUnit(text: string): UnitPart[] {
  if (!/\d/.test(text)) return [{ text, unit: false }];
  const parts: UnitPart[] = [];
  let at = 0;
  for (const match of text.matchAll(FIGURE)) {
    const start = match.index ?? 0;
    if (start > at) parts.push({ text: text.slice(at, start), unit: true });
    parts.push({ text: match[0], unit: false });
    at = start + match[0].length;
  }
  if (at < text.length) parts.push({ text: text.slice(at), unit: true });
  return parts;
}
