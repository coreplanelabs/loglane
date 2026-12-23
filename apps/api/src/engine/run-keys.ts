import { Exception } from "@loglane/core";
import { engineForValues } from "./choose";
import { QueryRunner } from "./clients";
import { FIXED_FIELDS, METADATA_PREFIX, resolveKey, valueTypeOf } from "./fields";
import { FIXED_PRESENCE_COLUMNS, lakeKeysSampleSql, lakeValuesSql } from "./lake-sql";
import { groupValue, toList, toNumber } from "./mapping";
import type { EngineDeps } from "./run-query";
import type { InWorkspace, KeyItem, KeysRequest, Needle, ValueItem, ValueType, ValuesRequest } from "@loglane/telemetry/query";
import { clamp, validateScope } from "./validate";
import { waeValuesSql } from "./wae-sql";

export const KEYS_SAMPLE_SIZE = 1000;
const DEFAULT_KEYS_LIMIT = 100;
const MAX_KEYS_LIMIT = 1000;
const DEFAULT_VALUES_LIMIT = 50;
const MAX_VALUES_LIMIT = 1000;

const METADATA_BY_COLUMN = new Map(FIXED_FIELDS.map((field) => [field.column, field]));

function needleMatcher(needle: Needle | undefined): (text: string) => boolean {
  if (!needle) return () => true;
  if (needle.isRegex) {
    let pattern: RegExp;
    try {
      pattern = new RegExp(needle.value, needle.matchCase ? "" : "i");
    } catch {
      throw new Exception("Telemetry key needle is not a valid regex", 400, { needle: needle.value.slice(0, 200) });
    }
    return (text) => pattern.test(text);
  }
  if (needle.matchCase) return (text) => text.includes(needle.value);
  const lowered = needle.value.toLowerCase();
  return (text) => text.toLowerCase().includes(lowered);
}

function asNames(value: unknown): string[] {
  return toList(value).filter((name): name is string => typeof name === "string");
}

export async function runKeys(deps: EngineDeps, request: InWorkspace<KeysRequest>): Promise<KeyItem[]> {
  validateScope(request);
  const runner = new QueryRunner(deps.lake, deps.wae, false);
  const rows = await runner.runLake(
    lakeKeysSampleSql({ workspaceId: request.workspaceId, timeframe: request.timeframe, datasets: request.datasets, filters: request.filters }, KEYS_SAMPLE_SIZE),
  );

  const keys = new Map<string, KeyItem>();
  const see = (key: string, type: ValueType, at: number) => {
    const id = `${type}:${key}`;
    const current = keys.get(id);
    if (!current || current.lastSeenAt < at) keys.set(id, { key, type, lastSeenAt: at });
  };
  for (const row of rows) {
    const at = toNumber(row.tsMs) ?? 0;
    see("dataset", "string", at);
    for (const column of FIXED_PRESENCE_COLUMNS) {
      if (toNumber(row[`has_${column}`]) !== 1) continue;
      const field = METADATA_BY_COLUMN.get(column);
      if (field) see(`${METADATA_PREFIX}${field.name}`, field.valueType, at);
    }
    for (const name of asNames(row.attrNames)) see(name, "string", at);
    for (const name of asNames(row.numAttrNames)) see(name, "number", at);
  }

  const matches = needleMatcher(request.keyNeedle);
  return [...keys.values()]
    .filter((item) => matches(item.key))
    .sort((a, b) => b.lastSeenAt - a.lastSeenAt || a.key.localeCompare(b.key))
    .slice(0, clamp(request.limit, DEFAULT_KEYS_LIMIT, MAX_KEYS_LIMIT));
}

export async function runValues(deps: EngineDeps, request: InWorkspace<ValuesRequest>): Promise<ValueItem[]> {
  validateScope(request);
  const resolved = resolveKey(request.key, request.type);
  const type = valueTypeOf(resolved);
  const limit = clamp(request.limit, DEFAULT_VALUES_LIMIT, MAX_VALUES_LIMIT);
  const runner = new QueryRunner(deps.lake, deps.wae, false);
  const engine = engineForValues({
    filters: request.filters,
    needle: request.needle,
    key: request.key,
    type: request.type,
    timeframe: request.timeframe,
    earliestMs: deps.waeEarliestMs,
  });

  if (engine === "fast-path") {
    const rows = await runner.runWae(
      waeValuesSql(
        {
          workspaceId: request.workspaceId,
          dataset: deps.waeDataset,
          timeframe: request.timeframe,
          datasets: request.datasets,
          filters: request.filters,
          earliestMs: deps.waeEarliestMs,
        },
        resolved,
        limit,
      ),
    );
    return rows.map((row) => ({ key: request.key, type, value: groupValue(row.v, type), dataset: String(row.ds ?? ""), count: Math.round(toNumber(row.n) ?? 0) }));
  }

  const rows = await runner.runLake(
    lakeValuesSql({ workspaceId: request.workspaceId, timeframe: request.timeframe, datasets: request.datasets, filters: request.filters }, resolved, request.needle, limit),
  );
  return rows.map((row) => ({ key: request.key, type, value: groupValue(row.value, type), dataset: String(row.dataset ?? ""), count: toNumber(row.n) ?? 0 }));
}
