import { trimTrailing } from "@loglane/core";

// Cleans a string value before it is stored: removes terminal colour and control sequences, and the
// trailing backslashes a log line cut off mid-escape leaves behind. Quotes, spacing and newlines are kept:
// events are stored as JSON and the query engine escapes its own SQL literals, so escaping them here
// (as an earlier SQL-based store needed) would put backslashes in the data and flatten stack traces.
export function escapeSpecialCharacters<T extends string | number | boolean | undefined>(s: T): T {
  if (typeof s !== "string") return s;
  const res = trimTrailing(s, "\\")
    // biome-ignore lint/suspicious/noControlCharactersInRegex: ANSI escape stripper
    .replace(/[\u001b\u009b][[()#;?]*(?:[0-9]{1,4}(?:;[0-9]{0,4})*)?[0-9A-ORZcf-nqry=><]/g, "");
  return res as T;
}
