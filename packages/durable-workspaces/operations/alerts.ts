import { Exception, newId } from "@loglane/core";
import { canShowOnDashboard, isCompleteFilter, sanitizeExplorerQuery } from "@loglane/telemetry/explorer";
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { open, randomToken, type Sealed, type SecretBoxEnv, seal } from "@loglane/store/crypto";
import { registerPublicLink, unregisterResourceLinks } from "@loglane/store/public-links";
import { getDrizzleClient, type StoreEnv } from "../store";
import type {
  AlertDestination,
  AlertDestinationRow,
  AlertIncident,
  AlertIncidentEvent,
  AlertRuleDefinition,
  AlertRuleRow,
  DestinationConfig,
  DestinationSecret,
  HeartbeatDefinition,
  HeartbeatMonitorRow,
} from "../models/alerts";
import {
  type AlertComparator,
  type AlertSeverity,
  alertDestinations,
  alertIncidentEvents,
  alertIncidents,
  alertRules,
  type DestinationType,
  endpointMonitors,
  heartbeatMonitors,
  type IncidentEventKind,
  type IncidentSource,
  type IncidentStatus,
  type NoDataMode,
} from "../schemas/alerts";
import { disabledAtOnCreate, disabledAtOnUpdate, notFound, versionConflict, withoutSoftDelete } from "./versioned";

export type * from "../models/alerts";
export * from "../schemas/alerts";

type SecretEnv = StoreEnv & SecretBoxEnv;

export const MAX_ALERT_GROUPS = 50;

// Rules, destinations and heartbeats are deleted softly: the row keeps deleted_at and every read below
// leaves it out, so a deleted rule is not evaluated, a deleted destination is not notified and a deleted
// heartbeat neither takes pings nor alerts. Incidents are history and stay readable.
const liveRule = isNull(alertRules.deletedAt);
const liveDestination = isNull(alertDestinations.deletedAt);
const liveHeartbeat = isNull(heartbeatMonitors.deletedAt);

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
export const stringList = (value: unknown): string[] => (Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : []);
// Drizzle wraps the driver's error, so look at its cause too.
const isUniqueViolation = (error: unknown): boolean =>
  /UNIQUE constraint failed/i.test(String((error as Error)?.message ?? error)) || (error instanceof Error && error.cause !== undefined && isUniqueViolation(error.cause));

export function bounded(name: string, value: number, min: number, max: number): number {
  if (!Number.isInteger(value) || value < min || value > max) throw new Exception(`${name} must be a whole number from ${min} to ${max}.`, 400);
  return value;
}

export async function assertDestinationsExist(env: StoreEnv, ids: string[]): Promise<string[]> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return [];
  const rows = await getDrizzleClient(env)
    .select({ id: alertDestinations.id })
    .from(alertDestinations)
    .where(and(inArray(alertDestinations.id, unique), liveDestination));
  const known = new Set(rows.map((row) => row.id));
  const missing = unique.filter((id) => !known.has(id));
  if (missing.length) throw new Exception(`No destination ${missing.join(", ")}.`, 400, { missing });
  return unique;
}

// ---------- rules ----------

export interface RuleInput {
  name: string;
  enabled?: boolean;
  severity?: AlertSeverity;
  query: unknown;
  comparator: AlertComparator;
  threshold: number;
  windowMinutes: number;
  evaluationIntervalMinutes?: number;
  consecutiveBreaches?: number;
  consecutiveHealthy?: number;
  noData?: NoDataMode;
  renotifyMinutes?: number;
  destinationIds?: string[];
}

function toRule(row: AlertRuleRow): AlertRuleDefinition {
  return {
    ...withoutSoftDelete(row),
    enabled: row.disabledAt === null,
    query: sanitizeExplorerQuery(isRecord(row.query) ? row.query : {}),
    destinationIds: stringList(row.destinationIds),
  };
}

// The rule's query must be a complete calculation query; it alerts on the first calculation.
export function checkRuleQuery(value: unknown) {
  const query = sanitizeExplorerQuery(value);
  if (!canShowOnDashboard(query)) throw new Exception("An alert needs a calculation query with every calculation complete.", 400);
  // The query would run without a filter it cannot use, and the rule would watch every event. A row with no
  // key yet filters nothing, so it is dropped as it is in the explorer.
  query.filters = query.filters.filter((filter) => filter.key);
  const incomplete = query.filters.find((filter) => !isCompleteFilter(filter));
  if (incomplete) {
    const wanted = incomplete.type === "string" ? "a value" : `a ${incomplete.type}`;
    throw new Exception(`The filter on ${incomplete.key} needs ${wanted}${incomplete.value ? `, not "${incomplete.value}"` : ""}.`, 400);
  }
  return query;
}

function checkRuleNumbers(input: Partial<RuleInput>) {
  if (input.threshold !== undefined && !Number.isFinite(input.threshold)) throw new Exception("threshold must be a number.", 400);
  if (input.windowMinutes !== undefined) bounded("windowMinutes", input.windowMinutes, 1, 1440);
  if (input.evaluationIntervalMinutes !== undefined) bounded("evaluationIntervalMinutes", input.evaluationIntervalMinutes, 1, 1440);
  if (input.consecutiveBreaches !== undefined) bounded("consecutiveBreaches", input.consecutiveBreaches, 1, 60);
  if (input.consecutiveHealthy !== undefined) bounded("consecutiveHealthy", input.consecutiveHealthy, 1, 60);
  if (input.renotifyMinutes !== undefined) bounded("renotifyMinutes", input.renotifyMinutes, 0, 10_080);
}

export async function listRules(env: StoreEnv): Promise<AlertRuleDefinition[]> {
  const rows = await getDrizzleClient(env).select().from(alertRules).where(liveRule).orderBy(asc(alertRules.name));
  return rows.map(toRule);
}

export async function getRule(env: StoreEnv, id: string): Promise<AlertRuleDefinition | null> {
  const [row] = await getDrizzleClient(env)
    .select()
    .from(alertRules)
    .where(and(eq(alertRules.id, id), liveRule))
    .limit(1);
  return row ? toRule(row) : null;
}

export async function createRule(env: StoreEnv, input: RuleInput & { createdBy?: string | null }): Promise<AlertRuleDefinition> {
  checkRuleNumbers(input);
  const query = checkRuleQuery(input.query);
  const destinationIds = await assertDestinationsExist(env, input.destinationIds ?? []);
  const now = Date.now();
  const [row] = await getDrizzleClient(env)
    .insert(alertRules)
    .values({
      id: newId("alert_rule"),
      name: input.name,
      disabledAt: disabledAtOnCreate(input.enabled, now),
      severity: input.severity ?? "warning",
      query,
      comparator: input.comparator,
      threshold: input.threshold,
      windowMinutes: input.windowMinutes,
      evaluationIntervalMinutes: input.evaluationIntervalMinutes ?? 1,
      consecutiveBreaches: input.consecutiveBreaches ?? 2,
      consecutiveHealthy: input.consecutiveHealthy ?? 2,
      noData: input.noData ?? "skip",
      renotifyMinutes: input.renotifyMinutes ?? 60,
      destinationIds,
      createdBy: input.createdBy ?? null,
      lastEditedBy: input.createdBy ?? null,
      createdAt: now,
      updatedAt: now,
      version: 1,
    })
    .returning();
  return toRule(row as AlertRuleRow);
}

export async function updateRule(env: StoreEnv, id: string, input: Partial<RuleInput> & { version: number; editedBy?: string | null }): Promise<AlertRuleDefinition> {
  checkRuleNumbers(input);
  const { version, query, destinationIds, enabled, editedBy, ...rest } = input;
  const now = Date.now();
  const set: Partial<typeof alertRules.$inferInsert> = { ...rest, updatedAt: now };
  if (editedBy !== undefined) set.lastEditedBy = editedBy;
  const disabledAt = disabledAtOnUpdate(enabled, alertRules.disabledAt, now);
  if (query !== undefined) set.query = checkRuleQuery(query);
  if (destinationIds !== undefined) set.destinationIds = await assertDestinationsExist(env, destinationIds);
  const [row] = await getDrizzleClient(env)
    .update(alertRules)
    .set({ ...set, ...(disabledAt === undefined ? {} : { disabledAt }), version: sql`${alertRules.version} + 1` })
    .where(and(eq(alertRules.id, id), eq(alertRules.version, version), liveRule))
    .returning();
  if (!row) {
    const current = await getRule(env, id);
    if (!current) throw notFound("alert rule", id);
    throw versionConflict("alert rule", id, current.version);
  }
  // A disabled rule is not evaluated, so its open incidents could never resolve on their own.
  if (enabled === false) await resolveSourceIncidents(env, id, "rule disabled", "The rule was disabled.");
  // The rule's DurableAlert starts its series' counters over when it gets a changed query.
  return toRule(row);
}

export async function resolveSourceIncidents(env: StoreEnv, sourceId: string, resolvedBy: string, detail: string): Promise<void> {
  const now = Date.now();
  const open = await getDrizzleClient(env)
    .update(alertIncidents)
    .set({ status: "resolved", resolvedAt: now, resolvedBy })
    .where(and(eq(alertIncidents.sourceId, sourceId), eq(alertIncidents.status, "open")))
    .returning({ id: alertIncidents.id });
  for (const incident of open) await addIncidentEvent(env, { incidentId: incident.id, kind: "resolved", at: now, detail });
}

// Soft: the rule keeps its row (deleted_at set); the caller removes its DurableAlert.
export async function deleteRule(env: StoreEnv, id: string, deletedBy?: string | null): Promise<void> {
  const db = getDrizzleClient(env);
  const rows = await db
    .update(alertRules)
    .set({ deletedAt: Date.now(), deletedBy: deletedBy ?? null, ...(deletedBy !== undefined && { lastEditedBy: deletedBy }) })
    .where(and(eq(alertRules.id, id), liveRule))
    .returning({ id: alertRules.id });
  if (rows.length === 0) throw notFound("alert rule", id);
  // Its open incidents can no longer resolve on their own.
  await resolveSourceIncidents(env, id, "rule deleted", "The rule was deleted.");
}

// ---------- incidents ----------

export async function listIncidents(
  env: StoreEnv,
  options: { status?: IncidentStatus; sourceKind?: IncidentSource; sourceId?: string; limit?: number } = {},
): Promise<AlertIncident[]> {
  const where = [];
  if (options.status) where.push(eq(alertIncidents.status, options.status));
  if (options.sourceKind) where.push(eq(alertIncidents.sourceKind, options.sourceKind));
  if (options.sourceId) where.push(eq(alertIncidents.sourceId, options.sourceId));
  return (
    getDrizzleClient(env)
      .select()
      .from(alertIncidents)
      .where(where.length ? and(...where) : undefined)
      // Open first, then newest.
      .orderBy(sql`case when ${alertIncidents.status} = 'open' then 0 else 1 end`, desc(alertIncidents.openedAt))
      .limit(Math.min(Math.max(options.limit ?? 100, 1), 500))
  );
}

export async function getIncident(env: StoreEnv, id: string): Promise<AlertIncident | null> {
  const [row] = await getDrizzleClient(env).select().from(alertIncidents).where(eq(alertIncidents.id, id)).limit(1);
  return row ?? null;
}

export async function listIncidentEvents(env: StoreEnv, incidentId: string): Promise<AlertIncidentEvent[]> {
  return getDrizzleClient(env)
    .select()
    .from(alertIncidentEvents)
    .where(eq(alertIncidentEvents.incidentId, incidentId))
    .orderBy(asc(alertIncidentEvents.at), asc(alertIncidentEvents.id));
}

export async function listOpenIncidentsFor(env: StoreEnv, sourceId: string): Promise<AlertIncident[]> {
  return getDrizzleClient(env)
    .select()
    .from(alertIncidents)
    .where(and(eq(alertIncidents.sourceId, sourceId), eq(alertIncidents.status, "open")));
}

export async function addIncidentEvent(
  env: StoreEnv,
  event: { incidentId: string; kind: IncidentEventKind; at: number; actor?: string | null; destinationId?: string | null; ok?: boolean | null; detail?: string | null },
): Promise<AlertIncidentEvent> {
  const [row] = await getDrizzleClient(env)
    .insert(alertIncidentEvents)
    .values({
      id: newId("incident_event"),
      incidentId: event.incidentId,
      kind: event.kind,
      at: event.at,
      actor: event.actor ?? null,
      destinationId: event.destinationId ?? null,
      ok: event.ok ?? null,
      detail: event.detail ?? null,
    })
    .returning();
  return row as AlertIncidentEvent;
}

// Opens an incident, or hands back the one already open for the same source and group: the partial
// unique index refuses a second, so two overlapping ticks cannot open two.
export async function openIncident(
  env: StoreEnv,
  params: {
    sourceKind: IncidentSource;
    sourceId: string;
    title: string;
    groupKey: string;
    groupLabel?: string | null;
    severity: AlertSeverity;
    at: number;
    value?: number | null;
    threshold?: number | null;
    detail?: string | null;
  },
): Promise<{ incident: AlertIncident; created: boolean }> {
  const db = getDrizzleClient(env);
  try {
    const [row] = await db
      .insert(alertIncidents)
      .values({
        id: newId("incident"),
        sourceKind: params.sourceKind,
        sourceId: params.sourceId,
        ruleId: params.sourceKind === "rule" ? params.sourceId : null,
        heartbeatId: params.sourceKind === "heartbeat" ? params.sourceId : null,
        title: params.title,
        groupKey: params.groupKey,
        groupLabel: params.groupLabel ?? null,
        status: "open",
        severity: params.severity,
        openedAt: params.at,
        lastValue: params.value ?? null,
        threshold: params.threshold ?? null,
      })
      .returning();
    const incident = row as AlertIncident;
    await addIncidentEvent(env, { incidentId: incident.id, kind: "opened", at: params.at, detail: params.detail ?? null });
    return { incident, created: true };
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
    const [existing] = await db
      .select()
      .from(alertIncidents)
      .where(and(eq(alertIncidents.sourceId, params.sourceId), eq(alertIncidents.groupKey, params.groupKey), eq(alertIncidents.status, "open")))
      .limit(1);
    if (!existing) throw error;
    return { incident: existing, created: false };
  }
}

export async function updateIncident(env: StoreEnv, id: string, patch: Partial<Pick<AlertIncident, "lastNotifiedAt" | "lastValue" | "threshold" | "severity">>): Promise<void> {
  await getDrizzleClient(env).update(alertIncidents).set(patch).where(eq(alertIncidents.id, id));
}

export async function acknowledgeIncident(env: StoreEnv, id: string, actor: string | null): Promise<AlertIncident> {
  const now = Date.now();
  const [row] = await getDrizzleClient(env)
    .update(alertIncidents)
    .set({ acknowledgedAt: now, acknowledgedBy: actor })
    .where(and(eq(alertIncidents.id, id), eq(alertIncidents.status, "open"), isNull(alertIncidents.acknowledgedAt)))
    .returning();
  if (!row) {
    const current = await getIncident(env, id);
    if (!current) throw notFound("incident", id);
    if (current.status !== "open") throw new Exception("This incident is already resolved.", 409, { code: "not_open" });
    return current;
  }
  await addIncidentEvent(env, { incidentId: id, kind: "acknowledged", at: now, actor });
  return row;
}

// Resolves an open incident. Returns null when it was not open. After a manual resolve the caller tells
// the source's DurableAlert (setQuiet), so a series that still breaches is not reopened straight away.
export async function resolveIncident(
  env: StoreEnv,
  id: string,
  params: { at: number; manual: boolean; actor?: string | null; detail?: string | null },
): Promise<AlertIncident | null> {
  const db = getDrizzleClient(env);
  const [row] = await db
    .update(alertIncidents)
    .set({ status: "resolved", resolvedAt: params.at, resolvedBy: params.manual ? (params.actor ?? "manual") : "auto" })
    .where(and(eq(alertIncidents.id, id), eq(alertIncidents.status, "open")))
    .returning();
  if (!row) return null;
  await addIncidentEvent(env, {
    incidentId: id,
    kind: "resolved",
    at: params.at,
    actor: params.manual ? (params.actor ?? null) : null,
    detail: params.detail ?? (params.manual ? "Resolved by hand." : "Resolved automatically."),
  });
  return row;
}

export async function resolveIncidentByHand(env: StoreEnv, id: string, actor: string | null): Promise<AlertIncident> {
  const resolved = await resolveIncident(env, id, { at: Date.now(), manual: true, actor });
  if (resolved) return resolved;
  const current = await getIncident(env, id);
  if (!current) throw notFound("incident", id);
  return current;
}

// The last notification of a destination, shown on it.
export async function recordDelivery(env: StoreEnv, destinationId: string, result: { at: number; error: string | null }): Promise<void> {
  await getDrizzleClient(env).update(alertDestinations).set({ lastDeliveryAt: result.at, lastDeliveryError: result.error }).where(eq(alertDestinations.id, destinationId));
}

// ---------- destinations ----------

export type DestinationInput =
  | { type: "webhook" | "slack" | "discord"; name: string; enabled?: boolean; url: string }
  | { type: "email"; name: string; enabled?: boolean; to: string[] };

export type DestinationEdit = { version: number; name?: string; enabled?: boolean; url?: string; to?: string[]; editedBy?: string | null };

const EMAIL = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/;
export const MAX_EMAIL_RECIPIENTS = 20;

function checkUrl(type: DestinationType, raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new Exception("Enter a full URL, starting with https://.", 400);
  }
  // Plain http is allowed for a webhook (an endpoint on a private network or under test), not for chat hooks.
  const allowed = type === "webhook" ? ["https:", "http:"] : ["https:"];
  if (!allowed.includes(url.protocol)) throw new Exception(`A ${type} URL must start with https://.`, 400);
  return url;
}

function checkRecipients(to: string[]): string[] {
  const list = [...new Set(to.map((address) => address.trim().toLowerCase()).filter(Boolean))];
  if (list.length === 0) throw new Exception("Add at least one email address.", 400);
  if (list.length > MAX_EMAIL_RECIPIENTS) throw new Exception(`An email destination has at most ${MAX_EMAIL_RECIPIENTS} recipients.`, 400);
  const bad = list.find((address) => !EMAIL.test(address));
  if (bad) throw new Exception(`${bad} is not an email address.`, 400);
  return list;
}

function toDestination(row: AlertDestinationRow): AlertDestination {
  const { secret: _secret, config, ...rest } = withoutSoftDelete(row);
  const value = isRecord(config) ? config : {};
  const shown: DestinationConfig = {};
  if (Array.isArray(value.to)) shown.to = stringList(value.to);
  if (typeof value.urlHost === "string") shown.urlHost = value.urlHost;
  return { ...rest, enabled: rest.disabledAt === null, config: shown };
}

const isSealed = (value: unknown): value is Sealed => isRecord(value) && typeof value.ciphertext === "string" && typeof value.iv === "string";

export async function listDestinations(env: StoreEnv): Promise<AlertDestination[]> {
  const rows = await getDrizzleClient(env).select().from(alertDestinations).where(liveDestination).orderBy(asc(alertDestinations.name));
  return rows.map(toDestination);
}

export async function getDestination(env: StoreEnv, id: string): Promise<AlertDestination | null> {
  const [row] = await getDrizzleClient(env)
    .select()
    .from(alertDestinations)
    .where(and(eq(alertDestinations.id, id), liveDestination))
    .limit(1);
  return row ? toDestination(row) : null;
}

// Opens the sealed part of a destination for delivery. A deleted destination has nothing to open.
export async function readDestinationSecret(env: SecretEnv, id: string): Promise<DestinationSecret> {
  const [row] = await getDrizzleClient(env)
    .select({ secret: alertDestinations.secret })
    .from(alertDestinations)
    .where(and(eq(alertDestinations.id, id), liveDestination))
    .limit(1);
  if (!row || !isSealed(row.secret)) return {};
  const value = JSON.parse(await open(env, row.secret)) as unknown;
  if (!isRecord(value)) return {};
  return {
    url: typeof value.url === "string" ? value.url : undefined,
    signingSecret: typeof value.signingSecret === "string" ? value.signingSecret : undefined,
  };
}

// A webhook gets a signing secret made here; it is returned once, with the created destination.
export async function createDestination(
  env: SecretEnv,
  input: DestinationInput & { createdBy?: string | null },
): Promise<{ destination: AlertDestination; signingSecret: string | null }> {
  let config: DestinationConfig;
  let secret: DestinationSecret | null = null;
  let signingSecret: string | null = null;
  if (input.type === "email") {
    config = { to: checkRecipients(input.to) };
  } else {
    const url = checkUrl(input.type, input.url);
    config = { urlHost: url.host };
    if (input.type === "webhook") signingSecret = randomToken("whsec_", 32);
    secret = { url: url.toString(), ...(signingSecret ? { signingSecret } : {}) };
  }
  const now = Date.now();
  const [row] = await getDrizzleClient(env)
    .insert(alertDestinations)
    .values({
      id: newId("destination"),
      name: input.name,
      type: input.type,
      disabledAt: disabledAtOnCreate(input.enabled, now),
      config,
      secret: secret ? await seal(env, JSON.stringify(secret)) : null,
      createdBy: input.createdBy ?? null,
      lastEditedBy: input.createdBy ?? null,
      createdAt: now,
      updatedAt: now,
      version: 1,
    })
    .returning();
  return { destination: toDestination(row as AlertDestinationRow), signingSecret };
}

// A new URL replaces the old one and keeps a webhook's signing secret.
export async function updateDestination(env: SecretEnv, id: string, edit: DestinationEdit): Promise<AlertDestination> {
  const [current] = await getDrizzleClient(env)
    .select()
    .from(alertDestinations)
    .where(and(eq(alertDestinations.id, id), liveDestination))
    .limit(1);
  if (!current) throw notFound("destination", id);
  const now = Date.now();
  const set: Partial<typeof alertDestinations.$inferInsert> = { updatedAt: now };
  if (edit.name !== undefined) set.name = edit.name;
  if (edit.editedBy !== undefined) set.lastEditedBy = edit.editedBy;
  const disabledAt = disabledAtOnUpdate(edit.enabled, alertDestinations.disabledAt, now);
  if (current.type === "email" && edit.to !== undefined) set.config = { to: checkRecipients(edit.to) };
  if (current.type !== "email" && edit.url !== undefined && edit.url.trim() !== "") {
    const url = checkUrl(current.type, edit.url);
    const previous = await readDestinationSecret(env, id);
    set.config = { urlHost: url.host };
    set.secret = await seal(env, JSON.stringify({ ...previous, url: url.toString() }));
  }
  const [row] = await getDrizzleClient(env)
    .update(alertDestinations)
    .set({ ...set, ...(disabledAt === undefined ? {} : { disabledAt }), version: sql`${alertDestinations.version} + 1` })
    .where(and(eq(alertDestinations.id, id), eq(alertDestinations.version, edit.version), liveDestination))
    .returning();
  if (!row) throw versionConflict("destination", id, current.version);
  return toDestination(row);
}

// Soft: the row stays with deleted_at set. Rules, heartbeats and endpoints that pointed at it simply stop notifying it.
export async function deleteDestination(env: StoreEnv, id: string, deletedBy?: string | null): Promise<void> {
  const db = getDrizzleClient(env);
  const rows = await db
    .update(alertDestinations)
    .set({ deletedAt: Date.now(), deletedBy: deletedBy ?? null, ...(deletedBy !== undefined && { lastEditedBy: deletedBy }) })
    .where(and(eq(alertDestinations.id, id), liveDestination))
    .returning({ id: alertDestinations.id });
  if (rows.length === 0) throw notFound("destination", id);
  for (const table of [alertRules, heartbeatMonitors, endpointMonitors] as const) {
    const owners = await db.select({ id: table.id, destinationIds: table.destinationIds }).from(table);
    for (const owner of owners) {
      const ids = stringList(owner.destinationIds);
      if (ids.includes(id))
        await db
          .update(table)
          .set({ destinationIds: ids.filter((other) => other !== id) })
          .where(eq(table.id, owner.id));
    }
  }
}

// ---------- heartbeats ----------

export interface HeartbeatInput {
  name: string;
  enabled?: boolean;
  intervalSeconds: number;
  graceSeconds?: number;
  destinationIds?: string[];
}

const toHeartbeat = (row: HeartbeatMonitorRow): HeartbeatDefinition => ({
  ...withoutSoftDelete(row),
  enabled: row.disabledAt === null,
  destinationIds: stringList(row.destinationIds),
});

function checkHeartbeatNumbers(input: Partial<HeartbeatInput>) {
  if (input.intervalSeconds !== undefined) bounded("intervalSeconds", input.intervalSeconds, 60, 31 * 86_400);
  if (input.graceSeconds !== undefined) bounded("graceSeconds", input.graceSeconds, 0, 7 * 86_400);
}

export async function listHeartbeats(env: StoreEnv): Promise<HeartbeatDefinition[]> {
  const rows = await getDrizzleClient(env).select().from(heartbeatMonitors).where(liveHeartbeat).orderBy(asc(heartbeatMonitors.name));
  return rows.map(toHeartbeat);
}

export async function getHeartbeat(env: StoreEnv, id: string): Promise<HeartbeatDefinition | null> {
  const [row] = await getDrizzleClient(env)
    .select()
    .from(heartbeatMonitors)
    .where(and(eq(heartbeatMonitors.id, id), liveHeartbeat))
    .limit(1);
  return row ? toHeartbeat(row) : null;
}

export async function createHeartbeat(env: StoreEnv, input: HeartbeatInput & { createdBy?: string | null }): Promise<HeartbeatDefinition> {
  checkHeartbeatNumbers(input);
  const destinationIds = await assertDestinationsExist(env, input.destinationIds ?? []);
  const now = Date.now();
  const id = newId("heartbeat");
  const token = randomToken("hb_", 18);
  await registerPublicLink(env, { token, kind: "heartbeat", workspaceId: env.workspaceId, resourceId: id });
  const [row] = await getDrizzleClient(env)
    .insert(heartbeatMonitors)
    .values({
      id,
      name: input.name,
      token,
      disabledAt: disabledAtOnCreate(input.enabled, now),
      intervalSeconds: input.intervalSeconds,
      graceSeconds: input.graceSeconds ?? 0,
      destinationIds,
      createdBy: input.createdBy ?? null,
      lastEditedBy: input.createdBy ?? null,
      createdAt: now,
      updatedAt: now,
      version: 1,
    })
    .returning();
  return toHeartbeat(row as HeartbeatMonitorRow);
}

export async function updateHeartbeat(env: StoreEnv, id: string, input: Partial<HeartbeatInput> & { version: number; editedBy?: string | null }): Promise<HeartbeatDefinition> {
  checkHeartbeatNumbers(input);
  const { version, destinationIds, enabled, editedBy, ...rest } = input;
  const now = Date.now();
  const set: Partial<typeof heartbeatMonitors.$inferInsert> = { ...rest, updatedAt: now };
  if (editedBy !== undefined) set.lastEditedBy = editedBy;
  const disabledAt = disabledAtOnUpdate(enabled, heartbeatMonitors.disabledAt, now);
  if (destinationIds !== undefined) set.destinationIds = await assertDestinationsExist(env, destinationIds);
  const [row] = await getDrizzleClient(env)
    .update(heartbeatMonitors)
    .set({ ...set, ...(disabledAt === undefined ? {} : { disabledAt }), version: sql`${heartbeatMonitors.version} + 1` })
    .where(and(eq(heartbeatMonitors.id, id), eq(heartbeatMonitors.version, version), liveHeartbeat))
    .returning();
  if (row) return toHeartbeat(row);
  const current = await getHeartbeat(env, id);
  if (!current) throw notFound("heartbeat", id);
  throw versionConflict("heartbeat", id, current.version);
}

// Soft: the row stays with deleted_at set; its token stops resolving, and the caller removes its DurableAlert.
export async function deleteHeartbeat(env: StoreEnv, id: string, deletedBy?: string | null): Promise<void> {
  const db = getDrizzleClient(env);
  const rows = await db
    .update(heartbeatMonitors)
    .set({ deletedAt: Date.now(), deletedBy: deletedBy ?? null, ...(deletedBy !== undefined && { lastEditedBy: deletedBy }) })
    .where(and(eq(heartbeatMonitors.id, id), liveHeartbeat))
    .returning({ id: heartbeatMonitors.id });
  if (rows.length === 0) throw notFound("heartbeat", id);
  await unregisterResourceLinks(env, id);
  await resolveSourceIncidents(env, id, "heartbeat deleted", "The heartbeat was deleted.");
}
