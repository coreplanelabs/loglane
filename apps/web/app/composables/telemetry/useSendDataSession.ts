import { useTelemetryArrivals } from "~/composables/telemetry/useTelemetryArrivals";
import { useCreateToken } from "~/composables/tokens/useTokens";
import { useSettings } from "~/composables/useSettings";
import { READ_SCOPES } from "~/utils/workspaces";
import { encodeExplorerQuery } from "~/utils/telemetry/query";
import {
  type Arrival,
  CURL_TEST_SERVICE,
  type IngestEndpoints,
  type OtelSetup,
  type SendDataLanguage,
  sendDataSnippet,
  sendDataStatus,
  serviceTracesQuery,
  API_KEY_PLACEHOLDER,
  TOKEN_PLACEHOLDER,
} from "~/utils/telemetry/send-data";

// Shown until the settings load; the snippets fill in the deployment's endpoints when they do.
const PENDING_ENDPOINTS: IngestEndpoints = { events: "https://events.<your-domain>", otlp: "https://otel.<your-domain>", otlpGrpc: null };

// The state of one Send data screen: the token filled into the snippets, the snippets, and the
// events that arrive while `active` is on. The modal and the onboarding page share it.
export function useSendDataSession(options: { active: Ref<boolean>; onReceived?: (arrivals: Arrival[]) => void }) {
  const choice = ref<SendDataLanguage>("agent");
  const otelSetup = ref<OtelSetup>("sdk");
  const toast = useToast();
  const { copy } = useClipboard();
  const { settings, load: loadSettings } = useSettings();
  const { createToken } = useCreateToken("ingest");
  const { createToken: createApiKey } = useCreateToken("api");
  const { arrivals, queryable } = useTelemetryArrivals(options.active);

  // A token's secret shows only once, when it is created, so the screen creates its own and keeps the
  // secret for the rest of the page load: every snippet runs as copied and the person never picks one.
  const secret = useState<string | null>("send-data-token", () => null);
  const tokenFailed = useState("send-data-token-failed", () => false);
  const creating = useState("send-data-token-creating", () => false);
  // The agent prompt also connects the agent to the MCP server, with a read-only API key made the same way.
  const apiKey = useState<string | null>("send-data-api-key", () => null);
  const apiKeyDone = useState("send-data-api-key-done", () => false);
  const tokenReady = computed(() => (secret.value !== null || tokenFailed.value) && apiKeyDone.value);

  watch(
    options.active,
    async (isActive) => {
      if (!isActive || !import.meta.client) return;
      void loadSettings();
      if (secret.value || creating.value) return;
      creating.value = true;
      const [created, key] = await Promise.all([createToken("send-data").catch(() => null), createApiKey("coding agent (send data)", READ_SCOPES).catch(() => null)]);
      creating.value = false;
      secret.value = created?.secret ?? null;
      tokenFailed.value = secret.value === null;
      apiKey.value = key?.secret ?? null;
      apiKeyDone.value = true;
    },
    { immediate: true },
  );

  const origin = useRequestURL().origin;
  const status = computed(() => sendDataStatus(arrivals.value, queryable.value, CURL_TEST_SERVICE));
  watch(
    () => status.value.state,
    (state, before) => {
      if (state === "received" && before !== "received") options.onReceived?.(arrivals.value.filter((arrival) => queryable.value.includes(arrival.id)));
    },
  );

  const target = computed(() => ({
    endpoints: settings.value?.endpoints ?? PENDING_ENDPOINTS,
    token: secret.value ?? TOKEN_PLACEHOLDER,
    dataset: "my-app",
    service: "my-service",
    // The web worker forwards /mcp to the api worker, so the MCP server is on this app's own host.
    mcp: { url: `${origin}/mcp`, key: apiKey.value ?? API_KEY_PLACEHOLDER },
  }));
  const snippet = computed(() => sendDataSnippet(choice.value, choice.value === "bash" ? { ...target.value, service: CURL_TEST_SERVICE } : target.value, otelSetup.value));

  async function copyCode(code: string, title: string) {
    if (!tokenReady.value) return;
    await copy(code);
    toast.add({ title });
  }

  const testTraceLink = computed(() =>
    queryable.value.includes(CURL_TEST_SERVICE) ? { path: "/explore", query: { q: encodeExplorerQuery(serviceTracesQuery(CURL_TEST_SERVICE)) } } : null,
  );

  return reactive({
    choice,
    otelSetup,
    tokenReady,
    tokenFailed,
    snippet,
    copyCode,
    status,
    testTraceLink,
  });
}

export type SendDataSession = ReturnType<typeof useSendDataSession>;
