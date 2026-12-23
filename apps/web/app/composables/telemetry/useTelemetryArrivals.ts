import { useApi } from "../useApi";
import { buildQueryRequest, defaultExplorerQuery } from "~/utils/telemetry/query";
import { ARRIVAL_GROUP_KEY, type Arrival, arrivalFilters, arrivalsFrom, servicesInEvents } from "~/utils/telemetry/send-data";

const POLL_MS = 4000;
// A lake query takes seconds and the lake trails Analytics Engine by minutes, so it runs less often.
const LAKE_POLL_MS = 10_000;
const LAKE_SAMPLE = 50;
// The count runs on the fast path, which can stamp an event a little before the modal opened.
const LOOKBACK_MS = 60_000;

// Counts the events each service sent since `watching` turned on, so the Send data screen can show
// the first events as they arrive. The count reads Analytics Engine, which has an event within
// seconds, but the telemetry page reads the lake, which has it minutes later. `queryable` holds the
// services whose events the lake already returns, so the screen says "received" only for events a
// person can open.
export function useTelemetryArrivals(watching: Ref<boolean>) {
  const api = useApi();
  const arrivals = ref<Arrival[]>([]);
  const queryable = ref<Array<string | null>>([]);
  let since = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let lakeTimer: ReturnType<typeof setTimeout> | undefined;
  let lakePolling = false;
  let generation = 0;

  const waiting = () => arrivals.value.map((arrival) => arrival.id).filter((id) => !queryable.value.includes(id));
  const pending = () => waiting().length > 0;

  function sinceOpened(now: number) {
    return { kind: "absolute" as const, from: since - LOOKBACK_MS, to: now };
  }

  async function poll(run: number) {
    const now = Date.now();
    const query = { ...defaultExplorerQuery(), range: sinceOpened(now), groupBys: [{ type: "string" as const, value: ARRIVAL_GROUP_KEY }] };
    const requestBody = buildQueryRequest(query, { now });
    const response = await api.telemetry.query(requestBody).catch(() => null);
    if (run !== generation) return;
    if (response) arrivals.value = arrivalsFrom(response);
    if (pending() && !lakePolling) {
      lakePolling = true;
      void pollLake(run);
    }
    timer = setTimeout(() => void poll(run), POLL_MS);
  }

  async function pollLake(run: number) {
    const now = Date.now();
    const query = { ...defaultExplorerQuery(), view: "events" as const, range: sinceOpened(now) };
    const request = buildQueryRequest(query, { now });
    const requestBody = { ...request, limit: LAKE_SAMPLE, parameters: { ...request.parameters, filters: arrivalFilters(waiting()), filterCombination: "or" as const } };
    const response = await api.telemetry.query(requestBody).catch(() => null);
    if (run !== generation) return;
    if (response) queryable.value = [...new Set([...queryable.value, ...servicesInEvents(response)])];
    if (!pending()) {
      lakePolling = false;
      return;
    }
    lakeTimer = setTimeout(() => void pollLake(run), LAKE_POLL_MS);
  }

  function stop() {
    generation++;
    lakePolling = false;
    clearTimeout(timer);
    clearTimeout(lakeTimer);
  }

  watch(
    watching,
    (on) => {
      stop();
      if (!on || !import.meta.client) return;
      since = Date.now();
      arrivals.value = [];
      queryable.value = [];
      void poll(generation);
    },
    { immediate: true },
  );
  onScopeDispose(stop);

  return { arrivals, queryable };
}
