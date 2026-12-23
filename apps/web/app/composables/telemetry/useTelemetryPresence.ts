import { useApi } from "../useApi";
import { buildQueryRequest, defaultExplorerQuery, MAX_RANGE_MS } from "~/utils/telemetry/query";
import { totalCount } from "~/utils/telemetry/send-data";

// Whether Loglane received any event in the longest window one query reads. The count runs on the fast
// path, so the check is quick enough to run before a navigation.
export function useTelemetryPresence() {
  const api = useApi();

  async function hasTelemetryEvents(): Promise<boolean | null> {
    const now = Date.now();
    const query = { ...defaultExplorerQuery(), range: { kind: "relative" as const, ms: MAX_RANGE_MS } };
    const requestBody = buildQueryRequest(query, { now });
    const response = await api.telemetry.query(requestBody).catch(() => null);
    return response ? totalCount(response) > 0 : null;
  }

  return { hasTelemetryEvents };
}
