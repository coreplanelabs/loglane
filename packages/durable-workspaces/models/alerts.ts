import type { ExplorerQuery } from "@loglane/telemetry/explorer";
import type { SoftDeleteColumns } from "./soft-delete";
import type { alertDestinations, alertIncidentEvents, alertIncidents, alertRules, endpointMonitors, HeartbeatStatus, heartbeatMonitors } from "../schemas/alerts";

export type AlertRuleRow = typeof alertRules.$inferSelect;
// A rule as the operations hand it out: its query read back through the explorer's sanitiser. Rules,
// destinations and heartbeats store `disabledAt` (null while enabled); `enabled` is derived from it.
// The workspace holds the definition; the rule's DurableAlert holds how its evaluations went.
export type AlertRuleDefinition = Omit<AlertRuleRow, "query" | "destinationIds" | SoftDeleteColumns> & { enabled: boolean; query: ExplorerQuery; destinationIds: string[] };
export interface AlertRuleStatus {
  lastEvaluatedAt: number | null;
  lastError: string | null;
}
// A rule as the API shows it and evaluation reads it: the definition with its status.
export type AlertRule = AlertRuleDefinition & AlertRuleStatus;

export type AlertIncident = typeof alertIncidents.$inferSelect;
export type AlertIncidentEvent = typeof alertIncidentEvents.$inferSelect;

export type AlertDestinationRow = typeof alertDestinations.$inferSelect;
// What may be shown: the recipients of an email destination, the host of a URL. Never the URL itself.
export interface DestinationConfig {
  to?: string[];
  urlHost?: string;
}
export type AlertDestination = Omit<AlertDestinationRow, "config" | "secret" | SoftDeleteColumns> & { enabled: boolean; config: DestinationConfig };
// The sealed part of a destination, opened only to deliver.
export interface DestinationSecret {
  url?: string;
  signingSecret?: string;
}

export type HeartbeatMonitorRow = typeof heartbeatMonitors.$inferSelect;
export type HeartbeatDefinition = Omit<HeartbeatMonitorRow, "destinationIds" | SoftDeleteColumns> & { enabled: boolean; destinationIds: string[] };
// What the heartbeat's DurableAlert keeps: it takes the pings.
export interface HeartbeatState {
  // When it was last turned back on: the wait for a ping starts there, not at a ping from before.
  enabledAt?: number | null;
  status: HeartbeatStatus;
  lastPingAt: number | null;
  // Why it is down: a missed ping or a /fail ping.
  lastFailAt: number | null;
  // Set by a manual resolve while still down; cleared when it comes back up (or after 24 h).
  quietSince: number | null;
}
export type HeartbeatMonitor = HeartbeatDefinition & HeartbeatState;

export type EndpointMonitorRow = typeof endpointMonitors.$inferSelect;
export type EndpointDefinition = Omit<EndpointMonitorRow, "conditions" | "destinationIds" | SoftDeleteColumns> & {
  enabled: boolean;
  conditions: string[];
  destinationIds: string[];
};
// What the endpoint's DurableAlert keeps: how its last check went, and since when it is alerting.
export interface EndpointState {
  status: HeartbeatStatus;
  lastCheckedAt: number | null;
  alertingSince: number | null;
}
export type EndpointMonitor = EndpointDefinition & EndpointState;
