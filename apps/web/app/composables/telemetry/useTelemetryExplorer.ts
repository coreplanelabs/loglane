import { useApi } from "../useApi";
import { useGlobalTimeframe } from "../useGlobalTimeframe";
import { useSettings } from "../useSettings";
import { useTelemetryBuilder } from "./useTelemetryBuilder";
import type { Ref } from "vue";
import { clampRange, exploreStartRange, sameRange } from "~/utils/global-timeframe";
import { buildQueryRequest, decodeExplorerQuery, defaultExplorerQuery, encodeExplorerQuery, type ExplorerQuery, sanitizeExplorerQuery } from "~/utils/telemetry/query";
import type { TelemetryEvent, TelemetryQueryResult } from "~/utils/telemetry/results";
import { type ApiError, getApiError } from "~/utils/api-types";

const QUERY_PARAM = "q";

const copyQuery = (query: ExplorerQuery): ExplorerQuery => JSON.parse(JSON.stringify(query));

// The query that ran lives in the URL, so a reload or a shared link runs the same query. The builder
// edits a draft; Run query, a tab, the time range and refresh all run the draft as it stands.
// Given `query`, the explorer is standalone: the query that ran lives in that ref instead of the URL.
export function useTelemetryExplorer(options: { query?: Ref<ExplorerQuery> } = {}) {
  const route = useRoute();
  const router = useRouter();
  const api = useApi();
  const local = options.query;

  // A fresh Explorer page (no query in its URL) starts on the range picked last on any page; a query in the URL,
  // a saved query's included, keeps its own range and becomes the range other pages open on.
  const globalTimeframe = useGlobalTimeframe();
  const { settings } = useSettings();
  const urlQuery = computed(() => (typeof route.query[QUERY_PARAM] === "string" ? route.query[QUERY_PARAM] : ""));
  // The query a fresh page starts on: the default, over the range picked last.
  const fresh = () =>
    globalTimeframe.range.value ? encodeExplorerQuery(exploreStartRange(defaultExplorerQuery(), false, globalTimeframe.range.value, settings.value?.maxQueryDays)) : "";
  const encoded = computed(() => {
    if (local) return encodeExplorerQuery(sanitizeExplorerQuery(local.value));
    return urlQuery.value || fresh();
  });
  const applied = computed(() => decodeExplorerQuery(encoded.value));
  // A fresh Explorer page runs nothing: it offers suggested queries, and the builder holds the starting query
  // until one is picked or Run query is pressed. Only then does a query reach the URL.
  const idle = computed(() => !local && !urlQuery.value);
  const { draft, running: loading, runRequests } = useTelemetryBuilder({ standalone: !!local });
  draft.value = copyQuery(applied.value);
  watch(applied, (query) => {
    draft.value = copyQuery(query);
  });

  const result = shallowRef<TelemetryQueryResult | null>(null);
  const events = shallowRef<TelemetryEvent[]>([]);
  const loadingMore = ref(false);
  const error = ref<ApiError | null>(null);
  const hasMore = ref(false);
  const ranAt = ref(0);
  let sequence = 0;

  async function send(query: ExplorerQuery, now: number, offset?: string) {
    return api.telemetry.query(buildQueryRequest(query, { now, offset }));
  }

  async function execute() {
    const query = applied.value;
    const run = ++sequence;
    const now = Date.now();
    loading.value = true;
    error.value = null;
    try {
      const next = await send(query, now);
      if (run !== sequence || !next) return;
      result.value = next;
      ranAt.value = now;
      events.value = next.events?.events ?? [];
      hasMore.value = query.view === "events" && (next.events?.hasMore ?? false);
    } catch (err) {
      if (run !== sequence) return;
      result.value = null;
      events.value = [];
      error.value = getApiError("Loglane could not run the query.", err);
    } finally {
      if (run === sequence) loading.value = false;
    }
  }

  async function loadMore() {
    const last = events.value.at(-1);
    if (!last || loadingMore.value) return;
    const run = sequence;
    loadingMore.value = true;
    try {
      const next = await send(applied.value, ranAt.value, last.$metadata.id);
      if (run !== sequence || !next) return;
      const page = next.events?.events ?? [];
      events.value = [...events.value, ...page];
      hasMore.value = next.events?.hasMore ?? false;
    } catch (err) {
      if (run === sequence) error.value = getApiError("Loglane could not load more events.", err);
    } finally {
      loadingMore.value = false;
    }
  }

  async function apply(query: ExplorerQuery) {
    const next = encodeExplorerQuery(query);
    if (next === encoded.value && !idle.value) {
      await execute();
      return;
    }
    if (local) local.value = copyQuery(query);
    // A new query closes the Outliers comparison opened on the old one's chart (Back reopens it).
    else await router.push({ query: { ...route.query, [QUERY_PARAM]: next, outliers: undefined } });
  }

  const run = () => apply(draft.value);
  watch(runRequests, () => void run());
  // Back to a fresh page: the builder holds the starting query, the URL loses the query (and the saved query
  // it came from), and the suggested queries come back.
  async function clear() {
    draft.value = copyQuery(decodeExplorerQuery(fresh()));
    if (!local && (urlQuery.value || route.query.saved)) await router.push({ path: route.path });
  }

  const setView = (view: ExplorerQuery["view"]) => apply({ ...draft.value, view });
  const setRange = (range: ExplorerQuery["range"], bucketMs: number | undefined) => apply({ ...draft.value, range, bucketMs });

  if (!local) {
    // Only this page's own route: while the router leaves Explorer, the route already describes the next page.
    const pageName = route.name;
    watch(
      [() => route.name, urlQuery, encoded],
      () => {
        if (route.name !== pageName) return;
        if (urlQuery.value) {
          // The global range held to the query limit is still the global range; only a different range replaces it.
          const global = globalTimeframe.range.value;
          if (!global || !sameRange(clampRange(global, settings.value?.maxQueryDays), applied.value.range)) globalTimeframe.set(applied.value.range);
        }
      },
      { immediate: true },
    );
  }

  onMounted(() => {
    watch(
      encoded,
      () => {
        if (idle.value) {
          // Back to a fresh page: what ran before is no longer what the URL says.
          sequence++;
          result.value = null;
          events.value = [];
          error.value = null;
          loading.value = false;
          return;
        }
        void execute();
      },
      { immediate: true },
    );
  });

  return { idle, applied, draft, result, clear, events, loading, loadingMore, hasMore, error, ranAt, run, apply, setView, setRange, refresh: execute, loadMore };
}
