import { defaultExplorerQuery, type ExplorerQuery } from "~/utils/telemetry/query";

// The query builder renders in the layout's second sidebar on a large screen and in the page
// otherwise, so the draft it edits, the running state and its run requests are shared state.
// A standalone explorer (the dashboard's widget editor) keeps its own, so it never touches Explorer's.
export function useTelemetryBuilder(options: { standalone?: boolean } = {}) {
  const draft = options.standalone ? ref<ExplorerQuery>(defaultExplorerQuery()) : useState<ExplorerQuery>("telemetry-explorer-draft", defaultExplorerQuery);
  const running = options.standalone ? ref(false) : useState("telemetry-explorer-running", () => false);
  const runRequests = options.standalone ? ref(0) : useState("telemetry-explorer-run-requests", () => 0);
  const requestRun = () => {
    runRequests.value++;
  };
  return { draft, running, runRequests, requestRun };
}
