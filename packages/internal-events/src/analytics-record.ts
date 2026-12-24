import { resourcePrefixes } from "@loglane/core";
import { CALCULATION_OPERATORS, EXPLORER_VIEWS, FILTER_OPERATIONS } from "@loglane/telemetry/explorer";
import { BUILD_STAMP_KEY } from "./build-stamp";
import type { Actor, BaseInternalEvent } from "./envelope";

// The copy of an event Loglane Cloud sends to Polylane; a self-hosted install sends nothing. It is built from an allow list:
// a field reaches Polylane only if it is one we chose, and anything else is dropped, never masked. What is kept is
// what product analytics needs (who, in which workspace, did what to which resource, how, how long, how many) and
// nothing a customer wrote or their telemetry said: no names, emails, IPs, queries, titles, services, datasets,
// paths, messages or URLs. The workspace's own audit trail (loglane-audit) is unaffected and keeps the whole event.

// Ids are kept when they are Loglane's own: a known prefix, then the 12 hex digits of the time and base36
// (`dsh_19b0c4e5a1f2h8t2…`), and for an MCP client its `.`-suffixed session. A field named `id` holding a slug is not one.
const ID_PREFIXES = [...new Set(Object.values(resourcePrefixes).map((entry) => entry.prefix))].sort((a, b) => b.length - a.length);
const LOGLANE_ID = new RegExp(`^(?:${ID_PREFIXES.join("|")})_[0-9a-f]{12}[0-9a-z]{4,}(?:\\.[0-9a-z]+)?$`);
const ID_KEYS: ReadonlySet<string> = new Set(["id", "createdBy", "lastEditedBy", "deletedBy", "resolvedBy", "acknowledgedBy", "invitedBy", "acceptedBy"]);
const isIdKey = (key: string) => ID_KEYS.has(key) || /[a-z]Ids?$/.test(key);

// Strings Loglane itself chose: enums, states, kinds, a changed field's name. Kept only as one short word, no spaces.
const ENUM_KEYS: ReadonlySet<string> = new Set([
  "type",
  "kind",
  "sourceKind",
  "view",
  "status",
  "position",
  "previousPosition",
  "method",
  "reason",
  "how",
  "via",
  "source",
  "purpose",
  "provider",
  "action",
  "operator",
  "comparator",
  "noData",
  "severity",
  "visibility",
  "destinationKind",
  "protocolVersion",
  "clientVersion",
  "version",
  "changes",
  "scopes",
  "contentType",
]);
const ENUM_VALUE = /^[A-Za-z0-9_.:/*-]{1,64}$/;

// Keys with a shape of their own: Loglane's vocabulary for a command, a tool, a page, a session.
const SHAPED: Readonly<Record<string, RegExp>> = {
  // A CLI command and the flags it was given, never their values (`markers create`, `--json`)
  command: /^[a-z][a-z0-9 -]{0,60}$/,
  flags: /^--?[a-z][a-z0-9-]{0,40}$/,
  // An MCP tool's name, or the route pattern a call went to (`GET /api/v1/datasets/{workspaceId}/{slug}`)
  tool: /^(?:[A-Za-z][A-Za-z0-9_.]{0,63}|(?:GET|POST|PUT|PATCH|DELETE) \/[A-Za-z0-9_/{}.-]{0,120})$/,
  // A page's route pattern (`/:workspace/dashboards/:id`)
  route: /^\/[A-Za-z0-9_/:.*-]{0,120}$/,
  // A session's reference: 12 hex digits of its token's hash
  ref: /^[0-9a-f]{12}$/,
};

// Values a customer types where Loglane offers a few of its own: only Loglane's are kept.
const MARKER_TYPES = new Set(["deployment", "release", "incident", "config", "custom"]);
const MARKER_SOURCES = new Set(["ci", "cli", "api", "ui", "mcp", "github-actions", "gitlab"]);
const VOCABULARY: Readonly<Record<string, Readonly<Record<string, ReadonlySet<string>>>>> = {
  marker: { type: MARKER_TYPES, source: MARKER_SOURCES },
};

// Per event type, fields kept that the rules above drop: the name an MCP client gives itself (Claude Code, Cursor).
const EXTRA: Readonly<Record<string, Readonly<Record<string, RegExp>>>> = {
  "mcp_session.created": { clientName: /^[A-Za-z0-9 ._()/@+-]{1,60}$/ },
};

// Objects whose own fields are walked with the same rules: the resources events carry, and a query's time range.
// Any other object (a dashboard's widgets, a marker's metadata, a rule's filters) is dropped, leaving only its size
// when it is a list.
const CONTAINER_KEYS: ReadonlySet<string> = new Set([
  "user",
  "workspace",
  "previous",
  "member",
  "invite",
  "key",
  "token",
  "query",
  "range",
  "dashboard",
  "share",
  "snapshot",
  "dataset",
  "marker",
  "issue",
  "rule",
  "heartbeat",
  "endpoint",
  "destination",
  "incident",
  "session",
  "config",
]);

// Fields that are the customer's even where a rule above would keep them. Checked by key, inside any container.
// `lastValue` and `threshold` are readings of, and limits on, the customer's own telemetry.
const ALWAYS_DROPPED: ReadonlySet<string> = new Set([
  "to",
  "urlHost",
  "url",
  "domain",
  "metadata",
  "release",
  "environment",
  "repository",
  "commit",
  "commitSha",
  "tags",
  "lastValue",
  "threshold",
]);

const MAX_DEPTH = 6;

type Scope = { type: string; container: string | null };

// An explorer query (a saved query's, an alert rule's) is stored as any JSON the client sent, so its keys are not
// Loglane's: it is read field by field. Kept: the view, the window, the bucket width and limit, how filters combine,
// which calculation operators and filter operations it uses, and how many datasets, filters and group-bys it has.
// Never a key, a value, a dataset, an alias or the search text.
const VIEWS: ReadonlySet<unknown> = new Set(EXPLORER_VIEWS);
const CALCULATIONS: ReadonlySet<unknown> = new Set(CALCULATION_OPERATORS);
const OPERATIONS: ReadonlySet<unknown> = new Set(FILTER_OPERATIONS);
const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const field = (item: unknown, key: string): unknown => (item && typeof item === "object" ? (item as Record<string, unknown>)[key] : undefined);

export function analyticsQuery(query: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (VIEWS.has(query.view)) out.view = query.view;
  const range = query.range as Record<string, unknown> | undefined;
  if (range?.kind === "relative" && finite(range.ms)) out.range = { kind: "relative", ms: range.ms };
  else if (range?.kind === "absolute" && finite(range.from) && finite(range.to)) out.range = { kind: "absolute", from: range.from, to: range.to };
  if (finite(query.bucketMs)) out.bucketMs = query.bucketMs;
  if (finite(query.limit)) out.limit = query.limit;
  if (query.filterCombination === "and" || query.filterCombination === "or") out.filterCombination = query.filterCombination;
  const calculations = list(query.calculations);
  out.calculations = calculations.map((item) => field(item, "operator")).filter((operator) => CALCULATIONS.has(operator));
  const filters = list(query.filters);
  out.filterOperations = filters.map((item) => field(item, "operation")).filter((operation) => OPERATIONS.has(operation));
  out.filtersCount = filters.length;
  out.datasetsCount = list(query.datasets).length;
  out.groupBysCount = list(query.groupBys).length;
  const needle = field(query, "needle");
  out.needle = typeof field(needle, "value") === "string" && (field(needle, "value") as string).length > 0;
  const order = field(field(query, "orderBy"), "order");
  if (order === "asc" || order === "desc") out.order = order;
  return out;
}

function keepString(key: string, value: string, scope: Scope): boolean {
  const extra = EXTRA[scope.type]?.[key];
  if (extra) return extra.test(value);
  const vocabulary = scope.container ? VOCABULARY[scope.container]?.[key] : undefined;
  if (vocabulary) return vocabulary.has(value);
  if (isIdKey(key)) return LOGLANE_ID.test(value);
  const shape = SHAPED[key];
  if (shape) return shape.test(value);
  return ENUM_KEYS.has(key) && ENUM_VALUE.test(value);
}

function pick(value: Record<string, unknown>, depth: number, scope: Scope): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(value)) {
    if (ALWAYS_DROPPED.has(key) || child === undefined) continue;
    if (child === null || typeof child === "number" || typeof child === "boolean") {
      out[key] = child;
    } else if (typeof child === "string") {
      if (keepString(key, child, scope)) out[key] = child;
    } else if (Array.isArray(child)) {
      const kept = child.every((item) => typeof item === "string" && keepString(key, item, scope));
      if (kept && child.length) out[key] = child;
      else out[`${key}Count`] = child.length;
    } else if (key === "query" && scope.container !== null && typeof child === "object") {
      // Inside a saved query or a rule, `query` is the explorer query; at the top of a saved query event, the saved query.
      out[key] = analyticsQuery(child as Record<string, unknown>);
    } else if (typeof child === "object" && CONTAINER_KEYS.has(key) && depth < MAX_DEPTH) {
      const nested = pick(child as Record<string, unknown>, depth + 1, { type: scope.type, container: key });
      if (Object.keys(nested).length) out[key] = nested;
    }
  }
  return out;
}

// The build stamp is Loglane's own (its `commit` is our commit, not a customer's), all but the version's tag, which
// is whatever whoever deploys passes to `wrangler deploy --tag`.
const BUILD_KEYS = ["worker", "version", "deployedAt", "commit"] as const;
function pickBuild(build: unknown): Record<string, unknown> | null {
  if (!build || typeof build !== "object") return null;
  const out: Record<string, unknown> = {};
  for (const key of BUILD_KEYS) {
    const value = (build as Record<string, unknown>)[key];
    if (typeof value === "string" && ENUM_VALUE.test(value)) out[key] = value;
  }
  return out;
}

export function analyticsData(data: Record<string, unknown> | null | undefined, type = ""): Record<string, unknown> {
  if (!data || typeof data !== "object") return {};
  const { [BUILD_STAMP_KEY]: build, ...rest } = JSON.parse(JSON.stringify(data)) as Record<string, unknown>;
  const stamp = pickBuild(build);
  return { ...(stamp ? { [BUILD_STAMP_KEY]: stamp } : {}), ...pick(rest, 0, { type, container: null }) };
}

export function analyticsActor(actor: Actor | null | undefined): { type: string; id?: string; userId?: string } {
  if (!actor || typeof actor !== "object") return { type: "system" };
  if (actor.type === "user") return { type: "user", id: actor.id };
  if (actor.type === "api_key") return { type: "api_key", id: actor.id, userId: actor.userId };
  return { type: actor.type };
}

// A resource id is kept when it is a Loglane id, or for the resources whose id is Loglane's own vocabulary.
const RESOURCE_SHAPES: Readonly<Record<string, RegExp | undefined>> = {
  page: SHAPED.route,
  cli_command: SHAPED.command,
  mcp_tool: SHAPED.tool,
  session: SHAPED.ref,
  cli_session: SHAPED.ref,
};
function analyticsResource(resource: BaseInternalEvent["resource"]): { type: string; id?: string } {
  const id = String(resource.id ?? "");
  const keep = LOGLANE_ID.test(id) || RESOURCE_SHAPES[resource.type]?.test(id) === true;
  return keep ? { type: resource.type, id } : { type: resource.type };
}

export type AnalyticsRecord = {
  id?: string;
  type: string;
  timestamp?: number;
  origin: string;
  originVersion?: string;
  workspaceId?: string;
  deduplicationId?: string;
  actor: ReturnType<typeof analyticsActor>;
  resource: ReturnType<typeof analyticsResource>;
  context: { country?: string; colo?: string; requestId?: string };
  data: Record<string, unknown>;
};

const present = <T>(value: T | null | undefined): value is T => value !== null && value !== undefined && value !== "";

// The record shipped to Polylane. The request's IP, city and user agent are dropped; country and data centre stay.
export function analyticsRecord(event: BaseInternalEvent): AnalyticsRecord {
  const context: AnalyticsRecord["context"] = {};
  if (present(event.context?.country)) context.country = event.context.country;
  if (present(event.context?.colo)) context.colo = event.context.colo;
  if (present(event.context?.requestId)) context.requestId = event.context.requestId;
  const record: AnalyticsRecord = {
    type: event.type,
    origin: event.origin,
    actor: analyticsActor(event.actor),
    resource: analyticsResource(event.resource),
    context,
    data: analyticsData(event.data, event.type),
  };
  if (present(event.id)) record.id = event.id;
  if (present(event.timestamp)) record.timestamp = event.timestamp;
  if (present(event.originVersion) && ENUM_VALUE.test(event.originVersion)) record.originVersion = event.originVersion;
  if (present(event.workspaceId)) record.workspaceId = event.workspaceId;
  if (present(event.deduplicationId)) record.deduplicationId = event.deduplicationId;
  return record;
}

// Events with nothing for analytics. None yet: every event is shipped, reduced to its allowed fields.
export const ANALYTICS_SKIPPED_TYPES: ReadonlySet<string> = new Set([]);
export function shipsToAnalytics(type: string): boolean {
  return !ANALYTICS_SKIPPED_TYPES.has(type);
}
