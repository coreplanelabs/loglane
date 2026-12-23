import { z } from "@hono/zod-openapi";
import {
  ALERT_COMPARATORS,
  ALERT_SEVERITIES,
  DESTINATION_TYPES,
  HEARTBEAT_STATUSES,
  INCIDENT_EVENT_KINDS,
  INCIDENT_SOURCES,
  INCIDENT_STATUSES,
  NO_DATA_MODES,
} from "../schemas/alerts";
import { zExplorerQuery } from "./saved-queries";

const name = z.string().trim().min(1).max(120);
const ids = z.array(z.string().min(1).max(128)).max(20);
const version = z.number().int().min(1);

// ---------- rules ----------

export const RULE_STATUSES = ["ok", "firing", "no_data", "pending", "disabled", "error"] as const;

export const zRuleGroupState = z
  .object({
    groupKey: z.string(),
    groupLabel: z.string().nullable(),
    lastStatus: z.enum(["breached", "healthy", "skipped"]).nullable(),
    lastValue: z.number().nullable(),
    consecutiveBreaches: z.number(),
    consecutiveHealthy: z.number(),
    lastEvaluatedAt: z.number().nullable(),
  })
  .openapi("AlertRuleGroupState");

export const zAlertRule = z
  .object({
    id: z.string(),
    name: z.string(),
    enabled: z.boolean().openapi({ description: "Derived: true while disabledAt is null." }),
    disabledAt: z.number().nullable().openapi({ description: "When it was disabled (epoch ms); null while it is enabled." }),
    severity: z.enum(ALERT_SEVERITIES),
    query: zExplorerQuery,
    comparator: z.enum(ALERT_COMPARATORS),
    threshold: z.number(),
    windowMinutes: z.number(),
    evaluationIntervalMinutes: z.number(),
    consecutiveBreaches: z.number(),
    consecutiveHealthy: z.number(),
    noData: z.enum(NO_DATA_MODES),
    renotifyMinutes: z.number(),
    destinationIds: z.array(z.string()),
    lastEvaluatedAt: z.number().nullable(),
    lastError: z.string().nullable(),
    createdBy: z.string().nullable(),
    lastEditedBy: z.string().nullable(),
    createdAt: z.number(),
    updatedAt: z.number(),
    version: z.number(),
    status: z.enum(RULE_STATUSES).openapi({ description: "firing while an incident is open; no_data when the last tick saw nothing; pending before the first tick." }),
    openIncidents: z.number(),
    groups: z.array(zRuleGroupState),
  })
  .openapi("AlertRule");

const zEnabledInput = z.boolean().optional().openapi({ description: "false disables it (stored as disabledAt, kept if it is already disabled); true enables it." });

const ruleFields = {
  name,
  enabled: zEnabledInput,
  severity: z.enum(ALERT_SEVERITIES).optional(),
  query: zExplorerQuery.openapi({ description: "A calculation query; the first calculation is alerted on. Its range is replaced by the window." }),
  comparator: z.enum(ALERT_COMPARATORS),
  threshold: z.number().finite(),
  windowMinutes: z.number().int().min(1).max(1440),
  evaluationIntervalMinutes: z
    .number()
    .int()
    .min(1)
    .max(1440)
    .optional()
    .openapi({ description: "At least a fifth of the window (at most 5 checks per window) and at most the window." }),
  consecutiveBreaches: z.number().int().min(1).max(60).optional(),
  consecutiveHealthy: z.number().int().min(1).max(60).optional(),
  noData: z.enum(NO_DATA_MODES).optional(),
  renotifyMinutes: z.number().int().min(0).max(10_080).optional().openapi({ description: "0 disables reminders." }),
  destinationIds: ids.optional(),
};

export const zCreateAlertRule = z.object(ruleFields).openapi("CreateAlertRule");
export const zEditAlertRule = z
  .object({
    version,
    name: name.optional(),
    enabled: ruleFields.enabled,
    severity: ruleFields.severity,
    query: zExplorerQuery.optional(),
    comparator: z.enum(ALERT_COMPARATORS).optional(),
    threshold: z.number().finite().optional(),
    windowMinutes: ruleFields.windowMinutes.optional(),
    evaluationIntervalMinutes: ruleFields.evaluationIntervalMinutes,
    consecutiveBreaches: ruleFields.consecutiveBreaches,
    consecutiveHealthy: ruleFields.consecutiveHealthy,
    noData: ruleFields.noData,
    renotifyMinutes: ruleFields.renotifyMinutes,
    destinationIds: ruleFields.destinationIds,
  })
  .openapi("EditAlertRule");

export const zPreviewAlertRule = z
  .object({
    query: zExplorerQuery,
    comparator: z.enum(ALERT_COMPARATORS),
    threshold: z.number().finite(),
    windowMinutes: z.number().int().min(1).max(1440),
    noData: z.enum(NO_DATA_MODES).optional(),
  })
  .openapi("PreviewAlertRule");

export const zAlertPreview = z
  .object({
    from: z.number(),
    to: z.number(),
    calculation: z.string(),
    groups: z.array(
      z.object({
        groupKey: z.string(),
        groupLabel: z.string().nullable(),
        value: z.number().nullable(),
        status: z.enum(["breached", "healthy", "skipped"]),
        reason: z.string(),
      }),
    ),
    truncated: z.boolean().openapi({ description: "More groups matched than an alert follows (50)." }),
  })
  .openapi("AlertPreview");

// ---------- incidents ----------

export const zIncident = z
  .object({
    id: z.string(),
    sourceKind: z.enum(INCIDENT_SOURCES),
    sourceId: z.string(),
    ruleId: z.string().nullable(),
    heartbeatId: z.string().nullable(),
    title: z.string(),
    groupKey: z.string(),
    groupLabel: z.string().nullable(),
    status: z.enum(INCIDENT_STATUSES),
    severity: z.enum(ALERT_SEVERITIES),
    openedAt: z.number(),
    resolvedAt: z.number().nullable(),
    resolvedBy: z.string().nullable(),
    lastNotifiedAt: z.number().nullable(),
    acknowledgedAt: z.number().nullable(),
    acknowledgedBy: z.string().nullable(),
    lastValue: z.number().nullable(),
    threshold: z.number().nullable(),
  })
  .openapi("Incident");

export const zIncidentEvent = z
  .object({
    id: z.string(),
    incidentId: z.string(),
    kind: z.enum(INCIDENT_EVENT_KINDS),
    at: z.number(),
    actor: z.string().nullable(),
    destinationId: z.string().nullable(),
    ok: z.boolean().nullable(),
    detail: z.string().nullable(),
  })
  .openapi("IncidentEvent");

// ---------- destinations ----------

export const zDestination = z
  .object({
    id: z.string(),
    name: z.string(),
    type: z.enum(DESTINATION_TYPES),
    enabled: z.boolean().openapi({ description: "Derived: true while disabledAt is null." }),
    disabledAt: z.number().nullable().openapi({ description: "When it was disabled (epoch ms); null while it is enabled." }),
    config: z.object({ to: z.array(z.string()).optional(), urlHost: z.string().optional() }),
    lastDeliveryAt: z.number().nullable(),
    lastDeliveryError: z.string().nullable(),
    createdBy: z.string().nullable(),
    lastEditedBy: z.string().nullable(),
    createdAt: z.number(),
    updatedAt: z.number(),
    version: z.number(),
  })
  .openapi("Destination");

const url = z.string().trim().min(1).max(2048);
const recipients = z.array(z.string().trim().min(3).max(254)).min(1).max(20);

export const zCreateDestination = z
  .discriminatedUnion("type", [
    z.object({ type: z.enum(["webhook", "slack", "discord"]), name, enabled: zEnabledInput, url }),
    z.object({ type: z.literal("email"), name, enabled: zEnabledInput, to: recipients }),
  ])
  .openapi("CreateDestination");

export const zEditDestination = z
  .object({
    version,
    name: name.optional(),
    enabled: zEnabledInput,
    url: url.optional().openapi({ description: "A new URL; leave out to keep the current one." }),
    to: recipients.optional(),
  })
  .openapi("EditDestination");

export const zDestinationTestResult = z
  .object({ ok: z.boolean(), status: z.number().nullable(), error: z.string().nullable(), attempts: z.number() })
  .openapi("DestinationTestResult");

// ---------- heartbeats ----------

export const zHeartbeat = z
  .object({
    id: z.string(),
    name: z.string(),
    token: z.string(),
    enabled: z.boolean().openapi({ description: "Derived: true while disabledAt is null." }),
    disabledAt: z.number().nullable().openapi({ description: "When it was disabled (epoch ms); null while it is enabled." }),
    intervalSeconds: z.number(),
    graceSeconds: z.number(),
    status: z.enum(HEARTBEAT_STATUSES),
    lastPingAt: z.number().nullable(),
    lastFailAt: z.number().nullable(),
    destinationIds: z.array(z.string()),
    createdBy: z.string().nullable(),
    lastEditedBy: z.string().nullable(),
    createdAt: z.number(),
    updatedAt: z.number(),
    version: z.number(),
    pingUrl: z.string(),
  })
  .openapi("Heartbeat");

export const zCreateHeartbeat = z
  .object({
    name,
    enabled: zEnabledInput,
    intervalSeconds: z
      .number()
      .int()
      .min(60)
      .max(31 * 86_400),
    graceSeconds: z
      .number()
      .int()
      .min(0)
      .max(7 * 86_400)
      .optional(),
    destinationIds: ids.optional(),
  })
  .openapi("CreateHeartbeat");

export const zEditHeartbeat = z
  .object({
    version,
    name: name.optional(),
    enabled: zEnabledInput,
    intervalSeconds: z
      .number()
      .int()
      .min(60)
      .max(31 * 86_400)
      .optional(),
    graceSeconds: z
      .number()
      .int()
      .min(0)
      .max(7 * 86_400)
      .optional(),
    destinationIds: ids.optional(),
  })
  .openapi("EditHeartbeat");
