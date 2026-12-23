import { Exception } from "@loglane/core";
import { lakePresenceSql, lakeValueSql, resolveKey, type ResolvedKey, valueTypeOf, waeAbsenceSql, waeColumn, type WaeColumn, waeHolds, waePresenceSql } from "./fields";
import { type Dialect, splitList, sqlNumber, sqlString } from "./sql";
import { type FilterGroup, type FilterLeaf, type FilterNode, MAX_FILTER_DEPTH, type Needle } from "@loglane/telemetry/query";

const COMPARATORS = { eq: "=", gt: ">", gte: ">=", lt: "<", lte: "<=" } as const;

// Operations Analytics Engine evaluates with the same meaning as the lake. It has no regex. Substring
// matching runs as LIKE, startsWith and endsWith on text columns, with a missing value handled as the lake
// handles NULL, and only for a value without LIKE wildcards (% and _) or a backslash, which it cannot escape.
const WAE_OPERATIONS = new Set<FilterLeaf["operation"]>(["eq", "neq", "gt", "gte", "lt", "lte", "in", "not_in", "exists", "is_null"]);
const WAE_TEXT_OPERATIONS = new Set<FilterLeaf["operation"]>(["includes", "not_includes", "starts_with", "ends_with"]);
const LIKE_UNSAFE = /[%_\\]/;

export function isGroup(node: FilterNode): node is FilterGroup {
  return node.kind === "group";
}

export function walkLeaves(nodes: FilterNode[] | undefined, visit: (leaf: FilterLeaf) => void, depth = 1): void {
  for (const node of nodes ?? []) {
    if (isGroup(node)) {
      if (depth > MAX_FILTER_DEPTH) {
        throw new Exception("Telemetry filter groups are nested too deeply", 400, { maxDepth: MAX_FILTER_DEPTH });
      }
      walkLeaves(node.filters, visit, depth + 1);
    } else {
      visit(node);
    }
  }
}

function literal(value: unknown, numeric: boolean, dialect: Dialect): string {
  return numeric ? sqlNumber(value) : sqlString(String(value ?? ""), dialect);
}

function requireValue(leaf: FilterLeaf): string | number | boolean {
  if (leaf.value === undefined) {
    throw new Exception("Telemetry filter needs a value", 400, { key: leaf.key, operation: leaf.operation });
  }
  return leaf.value;
}

function lakeLeafSql(leaf: FilterLeaf): string {
  const resolved = resolveKey(leaf.key, leaf.type);
  const numeric = valueTypeOf(resolved) === "number";
  const value = lakeValueSql(resolved);
  const op = leaf.operation;
  switch (op) {
    case "exists":
      return lakePresenceSql(resolved);
    case "is_null":
      return `NOT (${lakePresenceSql(resolved)})`;
    case "eq":
    case "gt":
    case "gte":
    case "lt":
    case "lte":
      return `${value} ${COMPARATORS[op]} ${literal(requireValue(leaf), numeric, "lake")}`;
    case "neq":
      return `(${value} <> ${literal(requireValue(leaf), numeric, "lake")} OR ${value} IS NULL)`;
    case "in":
      return `${value} IN (${splitList(requireValue(leaf))
        .map((item) => literal(item, numeric, "lake"))
        .join(", ")})`;
    case "not_in":
      return `(${value} NOT IN (${splitList(requireValue(leaf))
        .map((item) => literal(item, numeric, "lake"))
        .join(", ")}) OR ${value} IS NULL)`;
    case "includes":
      return `strpos(${textOf(resolved, value)}, ${sqlString(String(requireValue(leaf)), "lake")}) > 0`;
    case "not_includes":
      return `(strpos(${textOf(resolved, value)}, ${sqlString(String(requireValue(leaf)), "lake")}) = 0 OR ${value} IS NULL)`;
    case "starts_with":
      return `starts_with(${textOf(resolved, value)}, ${sqlString(String(requireValue(leaf)), "lake")})`;
    case "ends_with":
      return `ends_with(${textOf(resolved, value)}, ${sqlString(String(requireValue(leaf)), "lake")})`;
    case "regex":
      return `regexp_like(${textOf(resolved, value)}, ${sqlString(String(requireValue(leaf)), "lake")})`;
  }
}

function textOf(resolved: ResolvedKey, value: string): string {
  return valueTypeOf(resolved) === "number" ? `CAST(${value} AS VARCHAR)` : value;
}

function combine(parts: string[], combination: "and" | "or"): string | null {
  if (parts.length === 0) return null;
  if (parts.length === 1) return parts[0] ?? null;
  return `(${parts.join(combination === "or" ? " OR " : " AND ")})`;
}

export function lakeFiltersSql(nodes: FilterNode[] | undefined, combination: "and" | "or" = "and", depth = 1): string | null {
  const parts: string[] = [];
  for (const node of nodes ?? []) {
    if (isGroup(node)) {
      if (depth > MAX_FILTER_DEPTH) {
        throw new Exception("Telemetry filter groups are nested too deeply", 400, { maxDepth: MAX_FILTER_DEPTH });
      }
      const inner = lakeFiltersSql(node.filters, node.filterCombination, depth + 1);
      if (inner) parts.push(inner);
    } else {
      parts.push(lakeLeafSql(node));
    }
  }
  return combine(parts, combination);
}

const NEEDLE_COLUMNS = [`"message"`, `"error"`, `"source"`, `array_to_string("attrValues", ' ')`];

export function lakeNeedleSql(needle: Needle): string {
  const matchCase = needle.matchCase ?? false;
  const parts = NEEDLE_COLUMNS.map((column) => {
    if (needle.isRegex) {
      return matchCase ? `regexp_like(${column}, ${sqlString(needle.value, "lake")})` : `regexp_like(${column}, ${sqlString(needle.value, "lake")}, 'i')`;
    }
    return matchCase ? `strpos(${column}, ${sqlString(needle.value, "lake")}) > 0` : `strpos(lower(${column}), ${sqlString(needle.value.toLowerCase(), "lake")}) > 0`;
  });
  return `(${parts.join(" OR ")})`;
}

// `from`: the window's start, when the caller is choosing an engine: a column Analytics Engine holds only
// since a later date does not qualify.
export function waeSupportsLeaf(leaf: FilterLeaf, from?: number): boolean {
  const column = waeColumn(resolveKey(leaf.key, leaf.type));
  if (!column || (from !== undefined && !waeHolds(column, from))) return false;
  if (WAE_OPERATIONS.has(leaf.operation)) return true;
  return WAE_TEXT_OPERATIONS.has(leaf.operation) && column.valueType === "string" && !LIKE_UNSAFE.test(String(leaf.value ?? ""));
}

export function waeSupportsFilters(nodes: FilterNode[] | undefined, from?: number): boolean {
  let supported = true;
  walkLeaves(nodes, (leaf) => {
    if (!waeSupportsLeaf(leaf, from)) supported = false;
  });
  return supported;
}

function waeLeafSql(leaf: FilterLeaf): string {
  const column = waeColumn(resolveKey(leaf.key, leaf.type));
  if (!column) {
    throw new Exception("Telemetry filter key is not in the fast path column map", 500, { key: leaf.key });
  }
  return waeConditionSql(column, leaf);
}

// The lake stores an absent value as NULL, and Analytics Engine as an empty blob or FAST_PATH_ABSENT.
// A comparison or IN list matches only a present value. A neq or NOT IN list also matches an absent
// value, as the lake's `OR ... IS NULL` does, whatever value the filter names.
function waeConditionSql(column: WaeColumn, leaf: FilterLeaf): string {
  const numeric = column.valueType === "number";
  const op = leaf.operation;
  const whenPresent = (condition: string) => `(${waePresenceSql(column)} AND ${condition})`;
  const orAbsent = (condition: string) => `(${waeAbsenceSql(column)} OR ${whenPresent(condition)})`;
  const list = () =>
    splitList(requireValue(leaf))
      .map((item) => literal(item, numeric, "wae"))
      .join(", ");
  switch (op) {
    case "exists":
      return waePresenceSql(column);
    case "is_null":
      return waeAbsenceSql(column);
    case "eq":
    case "gt":
    case "gte":
    case "lt":
    case "lte":
      return whenPresent(`${column.column} ${COMPARATORS[op]} ${literal(requireValue(leaf), numeric, "wae")}`);
    case "neq":
      return orAbsent(`${column.column} != ${literal(requireValue(leaf), numeric, "wae")}`);
    case "in":
      return whenPresent(`${column.column} IN (${list()})`);
    case "not_in":
      return orAbsent(`${column.column} NOT IN (${list()})`);
    case "includes":
      return whenPresent(`${column.column} LIKE ${sqlString(`%${requireValue(leaf)}%`, "wae")}`);
    case "not_includes":
      return orAbsent(`${column.column} NOT LIKE ${sqlString(`%${requireValue(leaf)}%`, "wae")}`);
    case "starts_with":
      return whenPresent(`startsWith(${column.column}, ${sqlString(String(requireValue(leaf)), "wae")})`);
    case "ends_with":
      return whenPresent(`endsWith(${column.column}, ${sqlString(String(requireValue(leaf)), "wae")})`);
    default:
      throw new Exception("Telemetry filter operation is not supported by the fast path", 500, { operation: op });
  }
}

export function waeFiltersSql(nodes: FilterNode[] | undefined, combination: "and" | "or" = "and", depth = 1): string | null {
  const parts: string[] = [];
  for (const node of nodes ?? []) {
    if (isGroup(node)) {
      if (depth > MAX_FILTER_DEPTH) {
        throw new Exception("Telemetry filter groups are nested too deeply", 400, { maxDepth: MAX_FILTER_DEPTH });
      }
      const inner = waeFiltersSql(node.filters, node.filterCombination, depth + 1);
      if (inner) parts.push(inner);
    } else {
      parts.push(waeLeafSql(node));
    }
  }
  return combine(parts, combination);
}
