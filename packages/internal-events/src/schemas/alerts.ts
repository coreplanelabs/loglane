import type {
  AlertDestination,
  AlertIncident,
  AlertRule,
  AlertRuleDefinition,
  EndpointDefinition,
  HeartbeatDefinition,
  HeartbeatState,
} from "@loglane/durable-workspaces/models/alerts";
import type { Event } from "./event";

export const alertEventTypes = [
  "alert_rule.created",
  "alert_rule.updated",
  "alert_rule.deleted",
  "alert_rule.previewed",
  "alert_rule.evaluated",
  "heartbeat.created",
  "heartbeat.updated",
  "heartbeat.deleted",
  "heartbeat.checked",
  "endpoint.created",
  "endpoint.updated",
  "endpoint.deleted",
  "destination.created",
  "destination.updated",
  "destination.deleted",
  "incident.opened",
  "incident.acknowledged",
  "incident.resolved",
  "alert_notification.sent",
  "alert_notification.failed",
] as const;

type Rule = AlertRule | AlertRuleDefinition;
// Never its ping token: anyone holding it can ping the heartbeat.
export type HeartbeatEventRecord = Omit<HeartbeatDefinition, "token"> & Partial<HeartbeatState>;
type Heartbeat = HeartbeatEventRecord;

type RuleEvent<Type extends string, Data extends Record<string, unknown> = { rule: Rule }> = Event<Type, "alert_rule", Data>;
export type AlertRuleCreated = RuleEvent<"alert_rule.created">;
export type AlertRuleUpdated = RuleEvent<"alert_rule.updated", { rule: Rule; changes: string[] }>;
export type AlertRuleDeleted = RuleEvent<"alert_rule.deleted">;
// The rule's query tried before saving. The resource id is `draft` for a rule not saved yet, and `rule` is null.
export type AlertRulePreviewed = RuleEvent<"alert_rule.previewed", { rule: Rule | null; groups: number; breaching: number; durationMs: number; ok: boolean; error: string | null }>;
// One evaluation, scheduled or asked for (`manual`, which only shows what it would find: it opens and resolves nothing).
export type AlertRuleEvaluated = RuleEvent<
  "alert_rule.evaluated",
  { ruleName: string; manual: boolean; ok: boolean; groups: number; breaching: number; opened: number; resolved: number; durationMs: number; error: string | null }
>;

type HeartbeatEvent<Type extends string, Data extends Record<string, unknown> = { heartbeat: Heartbeat }> = Event<Type, "heartbeat", Data>;
export type HeartbeatCreated = HeartbeatEvent<"heartbeat.created">;
export type HeartbeatUpdated = HeartbeatEvent<"heartbeat.updated", { heartbeat: Heartbeat; changes: string[] }>;
export type HeartbeatDeleted = HeartbeatEvent<"heartbeat.deleted">;
// Its deadline was checked: `up`, `down` (missed), or `waiting` for its first ping.
export type HeartbeatChecked = HeartbeatEvent<"heartbeat.checked", { heartbeatName: string; status: string; lastPingAt: number | null; opened: boolean; resolved: boolean }>;

// Single checks are not events: an endpoint is checked as often as every 30 seconds, and its object keeps them.
type EndpointEvent<Type extends string, Data extends Record<string, unknown> = { endpoint: EndpointDefinition }> = Event<Type, "endpoint", Data>;
export type EndpointCreated = EndpointEvent<"endpoint.created">;
export type EndpointUpdated = EndpointEvent<"endpoint.updated", { endpoint: EndpointDefinition; changes: string[] }>;
export type EndpointDeleted = EndpointEvent<"endpoint.deleted">;

type DestinationEvent<Type extends string, Data extends Record<string, unknown> = { destination: AlertDestination }> = Event<Type, "destination", Data>;
export type DestinationCreated = DestinationEvent<"destination.created">;
export type DestinationUpdated = DestinationEvent<"destination.updated", { destination: AlertDestination; changes: string[] }>;
export type DestinationDeleted = DestinationEvent<"destination.deleted">;

// `how`: by the evaluation (`automatic`), by a person (`manual`), or because its rule or heartbeat went away (`removed`).
type IncidentEvent<Type extends string, Data extends Record<string, unknown> = { incident: AlertIncident }> = Event<Type, "incident", Data>;
export type IncidentOpened = IncidentEvent<"incident.opened">;
export type IncidentAcknowledged = IncidentEvent<"incident.acknowledged">;
export type IncidentResolved = IncidentEvent<"incident.resolved", { incident: AlertIncident; how: "automatic" | "manual" | "removed" }>;

type NotificationData = { incidentId: string | null; destinationId: string; destinationKind: string; kind: string; attempts: number; status: number | null; error: string | null };
export type AlertNotificationSent = Event<"alert_notification.sent", "destination", NotificationData>;
export type AlertNotificationFailed = Event<"alert_notification.failed", "destination", NotificationData>;

export type AlertInternalEvent =
  | AlertRuleCreated
  | AlertRuleUpdated
  | AlertRuleDeleted
  | AlertRulePreviewed
  | AlertRuleEvaluated
  | HeartbeatCreated
  | HeartbeatUpdated
  | HeartbeatDeleted
  | HeartbeatChecked
  | EndpointCreated
  | EndpointUpdated
  | EndpointDeleted
  | DestinationCreated
  | DestinationUpdated
  | DestinationDeleted
  | IncidentOpened
  | IncidentAcknowledged
  | IncidentResolved
  | AlertNotificationSent
  | AlertNotificationFailed;
