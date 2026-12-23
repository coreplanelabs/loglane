import { useApi } from "../useApi";
import { buildKeysRequest, buildValuesRequest, type ExplorerQuery, type ValueType } from "~/utils/telemetry/query";
import type { TelemetryKeyItem, TelemetryValueItem } from "~/utils/telemetry/results";

// The pickers in the query builder read the keys and values Loglane received in the selected time range.
export function useTelemetryLookup() {
  const api = useApi();

  async function keys(query: ExplorerQuery, search?: string): Promise<TelemetryKeyItem[]> {
    return api.telemetry.keys(buildKeysRequest(query, { now: Date.now(), search }));
  }

  async function values(query: ExplorerQuery, key: string, type: ValueType, search?: string): Promise<TelemetryValueItem[]> {
    return api.telemetry.values(buildValuesRequest(query, { now: Date.now(), key, type, search }));
  }

  return { keys, values };
}
