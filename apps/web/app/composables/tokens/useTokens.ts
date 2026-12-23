import { useApi } from "~/composables/useApi";
import { type ApiError, getApiError, type Token, type TokenKind } from "~/utils/api-types";
import type { ApiKey, Membership, TelemetryToken } from "~/utils/workspaces";

export const TOKEN_KIND_LABELS: Record<TokenKind, { one: string; many: string; prefix: string }> = {
  ingest: { one: "ingest token", many: "ingest tokens", prefix: "lli_" },
  api: { one: "API key", many: "API keys", prefix: "llk_" },
};

const fromIngest = (token: TelemetryToken): Token => ({
  id: token.id,
  kind: "ingest",
  name: token.name,
  hint: token.hint,
  createdBy: token.createdBy,
  ownerId: null,
  scopes: null,
  createdAt: token.createdAt,
  lastUsedAt: token.lastUsedAt,
});

const fromApiKey = (key: ApiKey): Token => ({
  id: key.id,
  kind: "api",
  name: key.name,
  hint: key.hint,
  createdBy: key.createdBy,
  ownerId: key.ownerId,
  scopes: key.scopes,
  createdAt: key.createdAt,
  lastUsedAt: key.lastActiveAt,
});

// The tokens of one kind in the open workspace, shared by every screen that lists or creates them. The state
// is keyed by workspace, so switching workspaces never shows the last one's tokens.
export function useTokens(kind: TokenKind) {
  const workspace = useState<Membership | null>("workspace-current", () => null);
  const key = (suffix = "") => `tokens:${workspace.value?.id ?? "none"}:${kind}${suffix}`;
  const byKey = useState<Record<string, Token[] | undefined>>("tokens", () => ({}));
  const errors = useState<Record<string, ApiError | null | undefined>>("tokens-errors", () => ({}));
  const loading = useState<boolean>(`tokens:${kind}:loading`, () => false);
  const api = useApi();

  const tokens = computed<Token[]>({
    get: () => byKey.value[key()] ?? [],
    set: (value) => {
      byKey.value = { ...byKey.value, [key()]: value };
    },
  });
  const loaded = computed(() => byKey.value[key()] !== undefined);
  const error = computed(() => errors.value[key()] ?? null);

  async function list() {
    loading.value = true;
    const at = key();
    errors.value = { ...errors.value, [at]: null };
    try {
      const rows = kind === "api" ? (await api.apiKeys.list()).map(fromApiKey) : (await api.telemetryTokens.list()).map(fromIngest);
      byKey.value = { ...byKey.value, [at]: rows };
    } catch (err) {
      errors.value = { ...errors.value, [at]: getApiError(`Loglane could not list the ${TOKEN_KIND_LABELS[kind].many}.`, err) };
    } finally {
      loading.value = false;
    }
    return tokens.value;
  }

  async function rename(id: string, name: string) {
    if (kind === "api") await api.apiKeys.rename(id, name);
    else await api.telemetryTokens.rename(id, name);
    tokens.value = tokens.value.map((token) => (token.id === id ? { ...token, name } : token));
  }

  async function revoke(id: string) {
    if (kind === "api") await api.apiKeys.revoke(id);
    else await api.telemetryTokens.revoke(id);
    tokens.value = tokens.value.filter((token) => token.id !== id);
  }

  return { tokens, loading, loaded, error, list, rename, revoke };
}

export function useCreateToken(kind: TokenKind) {
  const loading = useState<boolean>(`tokens:${kind}:creating`, () => false);
  const api = useApi();
  const { tokens } = useTokens(kind);

  // Returns the token and its secret, which the API shows only this once. An API key may be limited to some
  // of the creator's scopes; without `scopes` it holds all of them.
  async function createToken(name: string, scopes?: string[]) {
    loading.value = true;
    try {
      let created: { token: Token; secret: string };
      if (kind === "api") {
        const result = await api.apiKeys.create(scopes ? { name, scopes } : { name });
        created = { token: fromApiKey(result.apiKey), secret: result.secret };
      } else {
        const result = await api.telemetryTokens.create(name);
        created = { token: fromIngest(result.token), secret: result.secret };
      }
      tokens.value = [created.token, ...tokens.value.filter((token) => token.id !== created.token.id)];
      return created;
    } finally {
      loading.value = false;
    }
  }

  return { createToken, loading };
}
