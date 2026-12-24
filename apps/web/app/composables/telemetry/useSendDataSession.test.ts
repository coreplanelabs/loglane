import { beforeEach, expect, test, vi } from "bun:test";
import { computed, nextTick, reactive, ref, watch } from "vue";

const copy = vi.fn();
const arrivals = ref<{ id: string | null; service: string; count: number }[]>([]);
const queryable = ref<Array<string | null>>([]);
const settings = ref<{ endpoints: { events: string; otlp: string; otlpGrpc: string | null } } | null>({
  endpoints: { events: "https://events.loglane.example", otlp: "https://otel.loglane.example", otlpGrpc: null },
});
let finishCreate!: (value: { token: { id: string }; secret: string } | null) => void;
const createToken = vi.fn(
  () =>
    new Promise<{ token: { id: string }; secret: string } | null>((resolve) => {
      finishCreate = resolve;
    }),
);

// The API key for the agent prompt's MCP server comes back at once; the ingest token when a test says.
const createApiKey = vi.fn(async () => ({ token: { id: "key-a" }, secret: "llk_real" }));
vi.mock("~/composables/tokens/useTokens", () => ({
  useCreateToken: (kind: string) => ({ createToken: kind === "api" ? createApiKey : createToken, loading: ref(false) }),
}));
vi.mock("~/composables/useSettings", () => ({ useSettings: () => ({ settings, load: async () => settings.value }) }));
vi.mock("~/composables/telemetry/useTelemetryArrivals", () => ({ useTelemetryArrivals: () => ({ arrivals, queryable }) }));

// useState keeps one value per key for the page load; the tests start each session from a fresh page.
let state = new Map<string, ReturnType<typeof ref>>();
Object.assign(globalThis, {
  computed,
  reactive,
  ref,
  watch,
  useState: <T>(key: string, init: () => T) => {
    if (!state.has(key)) state.set(key, ref(init()));
    return state.get(key);
  },
  useToast: () => ({ add: vi.fn() }),
  useClipboard: () => ({ copy }),
  useRequestURL: () => new URL("https://loglane.example/explore"),
});

const { useSendDataSession } = await import("./useSendDataSession");

beforeEach(() => {
  state = new Map();
  arrivals.value = [];
  queryable.value = [];
  copy.mockReset();
});

// The session waits for both its ingest token and its API key: let every pending promise settle.
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

function session() {
  return useSendDataSession({ active: ref(true) });
}

test("copy waits for the real token, so the clipboard never gets the placeholder", async () => {
  const send = session();
  await nextTick();
  expect(send.tokenReady).toBe(false);
  for (const choice of ["agent", "bash", "opentelemetry"] as const) {
    send.choice = choice;
    await send.copyCode(send.snippet.code, "Copied");
  }
  expect(copy).not.toHaveBeenCalled();

  finishCreate({ token: { id: "token-a" }, secret: "lli_real" });
  await settle();
  expect(send.tokenReady).toBe(true);
  await send.copyCode(send.snippet.code, "Copied");
  expect(copy).toHaveBeenCalledTimes(1);
  expect(copy.mock.calls[0]?.[0]).toContain("lli_real");
  expect(copy.mock.calls[0]?.[0]).toContain("https://otel.loglane.example");
  // The agent prompt also carries the MCP server on this app's host, with the API key made for it.
  send.choice = "agent";
  await send.copyCode(send.snippet.code, "Copied");
  expect(copy.mock.calls[1]?.[0]).toContain(`claude mcp add --scope user --transport http loglane https://loglane.example/mcp --header "Authorization: Bearer llk_real"`);
  // The prompt's key only reads: an agent can do over MCP what its key's scopes allow.
  const [, scopes] = createApiKey.mock.calls[0] as unknown as [string, string[]];
  expect(scopes).toContain("telemetry:read");
  expect(scopes.every((scope) => scope.endsWith(":read"))).toBe(true);
});

test("a failed token create lets the person copy the snippet and fill in a token", async () => {
  const send = session();
  await nextTick();
  finishCreate(null);
  await settle();
  expect(send.tokenFailed).toBe(true);
  expect(send.tokenReady).toBe(true);
});

test("the person hears that events arrived only once Explorer can show them", async () => {
  const onReceived = vi.fn();
  const send = useSendDataSession({ active: ref(true), onReceived });
  arrivals.value = [{ id: "curl-test", service: "curl-test", count: 15 }];
  await nextTick();
  expect(send.status.state).toBe("storing");
  expect(send.testTraceLink).toBeNull();
  expect(onReceived).not.toHaveBeenCalled();

  queryable.value = ["curl-test"];
  await nextTick();
  expect(send.status.state).toBe("received");
  expect(send.testTraceLink?.path).toBe("/explore");
  expect(onReceived).toHaveBeenCalledTimes(1);
  expect(onReceived).toHaveBeenCalledWith([{ id: "curl-test", service: "curl-test", count: 15 }]);
});
