import { Exception } from "@loglane/core";
import { lakeValueSql, resolveKey, type ResolvedKey, valueTypeOf, waeColumn, type WaeColumn, waeDouble } from "./fields";
import type { Calculation, CalculationOperator, Having } from "@loglane/telemetry/query";

const QUANTILES: Partial<Record<CalculationOperator, number>> = {
  median: 0.5,
  p001: 0.001,
  p01: 0.01,
  p05: 0.05,
  p10: 0.1,
  p25: 0.25,
  p75: 0.75,
  p90: 0.9,
  p95: 0.95,
  p99: 0.99,
  p999: 0.999,
};

const LAKE_ONLY_OPERATORS = new Set<CalculationOperator>(["stddev", "variance"]);
const COUNTING_OPERATORS = new Set<CalculationOperator>(["count", "uniq"]);

export function calculationLabel(calculation: Calculation): string {
  return calculation.key ? `${calculation.operator}(${calculation.key})` : calculation.operator;
}

export function calculationAlias(calculation: Calculation): string {
  return calculation.alias ?? calculationLabel(calculation);
}

// A count or sum of nothing is zero; any other statistic of nothing is undefined.
export function zeroFills(calculation: Calculation): boolean {
  return calculation.operator === "count" || calculation.operator === "uniq" || calculation.operator === "sum";
}

export function calculationKey(calculation: Calculation): ResolvedKey | null {
  if (!calculation.key) {
    if (calculation.operator !== "count") {
      throw new Exception("Telemetry calculation needs a key", 400, { operator: calculation.operator });
    }
    return null;
  }
  const defaultType = COUNTING_OPERATORS.has(calculation.operator) ? "string" : "number";
  return resolveKey(calculation.key, calculation.keyType ?? defaultType);
}

// A dataset rule that keeps one event in N writes N on the events it keeps, so each of them counts as N.
// Counts, sums and averages are weighted by it, on the lake as on the fast path.
export const LAKE_WEIGHT = `"sampleInterval"`;
export const LAKE_COUNT = `SUM(${LAKE_WEIGHT})`;

export function lakeCountIfSql(condition: string): string {
  return `SUM(CASE WHEN ${condition} THEN ${LAKE_WEIGHT} ELSE 0 END)`;
}

// The weight of the events that have the value. No ELSE: with no such event it is NULL, not a zero to divide by.
const lakeWeightOf = (value: string) => `SUM(CASE WHEN ${value} IS NOT NULL THEN ${LAKE_WEIGHT} END)`;

// As a DOUBLE, so that the mean of a whole-number column (a status code) is not a whole-number division. Every sum
// is written this one way: the engine refuses a query with two sums that differ only in a cast it can drop.
const lakeSumSql = (value: string) => `SUM(CAST(${value} AS DOUBLE) * ${LAKE_WEIGHT})`;

export function lakeAverageSql(value: string): string {
  return `${lakeSumSql(value)} / ${lakeWeightOf(value)}`;
}

// The sample variance of the events the kept ones stand for, from weighted sums. Rounding can leave a tiny
// negative where every value is the same, which has no square root, so the sign is dropped.
function lakeVarianceSql(value: string): string {
  const x = `CAST(${value} AS DOUBLE)`;
  const sum = lakeSumSql(value);
  const weight = lakeWeightOf(value);
  return `ABS((SUM(${x} * ${x} * ${LAKE_WEIGHT}) - ${sum} * ${sum} / ${weight}) / NULLIF(${weight} - 1, 0))`;
}

// Percentiles are not weighted on the lake. approx_percentile_cont_with_weight takes the rank from the number of
// rows instead of their total weight in the open-source DataFusion engine (checked on 43, 46 and 50): with half
// the rows at weight 10 it answered 19 for a median of 60. The fast path does weight them.
export function lakeAggregateSql(calculation: Calculation): string {
  const resolved = calculationKey(calculation);
  if (!resolved) return LAKE_COUNT;
  const value = lakeValueSql(resolved);
  if (calculation.operator === "count") return lakeCountIfSql(`${value} IS NOT NULL`);
  if (calculation.operator === "uniq") return `approx_distinct(${value})`;
  const numeric = valueTypeOf(resolved) === "number" ? value : `TRY_CAST(${value} AS DOUBLE)`;
  const quantile = QUANTILES[calculation.operator];
  if (quantile !== undefined) return `approx_percentile_cont(${numeric}, ${quantile})`;
  switch (calculation.operator) {
    case "sum":
      return lakeSumSql(numeric);
    case "avg":
      return lakeAverageSql(numeric);
    case "min":
      return `MIN(${numeric})`;
    case "max":
      return `MAX(${numeric})`;
    case "stddev":
      return `SQRT(${lakeVarianceSql(numeric)})`;
    case "variance":
      return lakeVarianceSql(numeric);
    default:
      throw new Exception("Telemetry calculation operator is not supported", 400, { operator: calculation.operator });
  }
}

// quantileExactWeighted needs an integer weight, and the sampler writes weights such as 1.005, so
// the weight keeps three decimals before the cast. A weight is at least 1 and at most one request's
// events, far below the UInt32 limit of about 4.3 million after the scale. The dataset rule's sample
// interval is a whole number, multiplied in on its own so that it does not eat into that limit.
export const PERCENTILE_WEIGHT_SCALE = 1000;

export function waePercentileWeightSql(): string {
  return `toUInt32(round(${waeDouble("weight")} * ${PERCENTILE_WEIGHT_SCALE})) * toUInt32(${waeDouble("sampleInterval")}) * _sample_interval`;
}

// No weight, in the type of the weight above: both branches of an if() must have the same one.
export function waeZeroPercentileWeightSql(): string {
  return `toUInt32(0) * toUInt32(${waeDouble("sampleInterval")}) * _sample_interval`;
}

export function waeWeightSql(): string {
  return `${waeDouble("weight")} * ${waeDouble("sampleInterval")} * _sample_interval`;
}

export function waeCalculationColumn(calculation: Calculation): WaeColumn | null | undefined {
  if (LAKE_ONLY_OPERATORS.has(calculation.operator)) return undefined;
  const resolved = calculationKey(calculation);
  if (!resolved) return null;
  const column = waeColumn(resolved);
  if (!column) return undefined;
  if (!COUNTING_OPERATORS.has(calculation.operator) && column.valueType !== "number") return undefined;
  return column;
}

export function waeAggregateSql(calculation: Calculation): string {
  const column = waeCalculationColumn(calculation);
  if (column === undefined) {
    throw new Exception("Telemetry calculation is not supported by the fast path", 500, { operator: calculation.operator, key: calculation.key });
  }
  const weight = waeWeightSql();
  if (calculation.operator === "count" || column === null) return `SUM(${weight})`;
  const x = column.column;
  if (calculation.operator === "uniq") return `count(DISTINCT ${x})`;
  const quantile = QUANTILES[calculation.operator];
  if (quantile !== undefined) return `quantileExactWeighted(${quantile})(${x}, ${waePercentileWeightSql()})`;
  switch (calculation.operator) {
    case "sum":
      return `SUM(${x} * ${weight})`;
    case "avg":
      return `SUM(${x} * ${weight}) / SUM(${weight})`;
    case "min":
      return `min(${x})`;
    case "max":
      return `max(${x})`;
    default:
      throw new Exception("Telemetry calculation is not supported by the fast path", 500, { operator: calculation.operator });
  }
}

export function havingIndex(having: Having, calculations: Calculation[]): number {
  const index = calculations.findIndex((calculation) => calculationAlias(calculation) === having.key || calculationLabel(calculation) === having.key);
  if (index < 0) {
    throw new Exception("Telemetry having names no calculation", 400, {
      key: having.key,
      guidance: `Use one of ${calculations.map(calculationAlias).join(", ")}.`,
    });
  }
  return index;
}

export function orderIndex(orderBy: { value: string } | undefined, calculations: Calculation[]): number {
  if (!orderBy) return 0;
  const index = calculations.findIndex((calculation) => calculationAlias(calculation) === orderBy.value || calculationLabel(calculation) === orderBy.value);
  return Math.max(index, 0);
}

export const HAVING_COMPARATORS = { eq: "=", neq: "<>", gt: ">", gte: ">=", lt: "<", lte: "<=" } as const;

export function havingHolds(value: number, having: Having): boolean {
  switch (having.operation) {
    case "eq":
      return value === having.value;
    case "neq":
      return value !== having.value;
    case "gt":
      return value > having.value;
    case "gte":
      return value >= having.value;
    case "lt":
      return value < having.value;
    case "lte":
      return value <= having.value;
  }
}
