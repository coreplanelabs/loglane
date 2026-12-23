import { type ListFilters, matchesListFilter } from "./list-filters";

// The pure half of useRecordList: search, filter, sort and page a list held whole in the browser.

// Whether a field matches a filter value: any of its values matches, "!" excludes them, and "~" is a
// case-insensitive substring.
export function matchesFilterValue(actual: unknown, value: string): boolean {
  if (!value.startsWith("~")) return matchesListFilter(actual, value);
  if (actual === null || actual === undefined) return false;
  return String(actual).toLowerCase().includes(value.slice(1).toLowerCase());
}

// Whether a row passes every filter, each key naming a field of the row. Lists whose filters are not plain
// fields pass their own matcher to useRecordList instead.
export function matchesFilters(row: object, filters: ListFilters): boolean {
  const fields = row as Record<string, unknown>;
  for (const [key, value] of Object.entries(filters)) {
    if (value && !matchesFilterValue(fields[key], value)) return false;
  }
  return true;
}

export function normalizeQuery(query: string): string {
  return query.trim().toLowerCase();
}

export function matchesQuery(fields: ReadonlyArray<string | null | undefined>, query: string): boolean {
  const needle = normalizeQuery(query);
  if (!needle) return true;
  return fields.some((field) => !!field && field.toLowerCase().includes(needle));
}

export type TextSegment = { text: string; match: boolean };

// A row's text cut where the search matches it, so HighlightedText can mark each match.
export function highlightSegments(text: string, query: string): TextSegment[] {
  const needle = normalizeQuery(query);
  if (!needle || !text) return [{ text, match: false }];
  const haystack = text.toLowerCase();
  const segments: TextSegment[] = [];
  let cursor = 0;
  let index = haystack.indexOf(needle);
  while (index !== -1) {
    if (index > cursor) segments.push({ text: text.slice(cursor, index), match: false });
    segments.push({ text: text.slice(index, index + needle.length), match: true });
    cursor = index + needle.length;
    index = haystack.indexOf(needle, cursor);
  }
  if (cursor < text.length) segments.push({ text: text.slice(cursor), match: false });
  return segments;
}

export type SortValue = string | number | null | undefined;
export type RecordListSort = { key: string; direction: "asc" | "desc" };

// Empty values sort last in both directions.
export function compareSortValues(a: SortValue, b: SortValue, direction: "asc" | "desc"): number {
  const aEmpty = a === null || a === undefined || a === "";
  const bEmpty = b === null || b === undefined || b === "";
  if (aEmpty || bEmpty) return aEmpty === bEmpty ? 0 : aEmpty ? 1 : -1;
  const order = typeof a === "number" && typeof b === "number" ? a - b : String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: "base" });
  return direction === "asc" ? order : -order;
}

export function parseSort(raw: string): RecordListSort | null {
  const [key, direction] = raw.split(":");
  return key && (direction === "asc" || direction === "desc") ? { key, direction } : null;
}

export function formatSort(sort: RecordListSort | null): string {
  return sort ? `${sort.key}:${sort.direction}` : "";
}

export function sortRows<T>(rows: readonly T[], sort: RecordListSort, sortValue: (row: T, key: string) => SortValue): T[] {
  // Array.prototype.sort is stable, so rows that tie keep the order the server gave them.
  return [...rows].sort((a, b) => compareSortValues(sortValue(a, sort.key), sortValue(b, sort.key), sort.direction));
}

export const PAGE_SIZES = [10, 20, 50, 100] as const;
export const DEFAULT_PAGE_SIZE = 20;

export function pageCount(total: number, perPage: number): number {
  return Math.max(1, Math.ceil(total / perPage));
}

// The page asked for, held inside the pages the rows fill, so a filter that shrinks the list never strands it
// on an empty page.
export function clampPage(page: number, total: number, perPage: number): number {
  return Math.min(Math.max(1, Math.floor(page) || 1), pageCount(total, perPage));
}

export function pageRows<T>(rows: readonly T[], page: number, perPage: number): T[] {
  const current = clampPage(page, rows.length, perPage);
  return rows.slice((current - 1) * perPage, current * perPage);
}
