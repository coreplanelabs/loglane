import type { ConditionResult } from "@loglane/core/endpoint-conditions";
import { integer, primaryKey, real, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { HEARTBEAT_STATUSES } from "@loglane/durable-workspaces/schemas";

// The one row of this object: which rule or heartbeat it is, a copy of its definition (the workspace's
// object holds the original; the api hands a copy here after every create and update), and what changes on
// every evaluation or ping.
export const alert = sqliteTable("alert", {
  id: text("id").primaryKey(),
  workspaceId: text("workspace_id").notNull(),
  kind: text("kind", { enum: ["rule", "heartbeat", "endpoint"] }).notNull(),
  definition: text("definition", { mode: "json" }).notNull(),
  configuredAt: integer("configured_at").notNull(),
  // Rules.
  lastEvaluatedAt: integer("last_evaluated_at"),
  lastError: text("last_error"),
  // The rule's open incidents by group key (incident id), mirrored from the workspace's object so an
  // evaluation where nothing is open or breaching needs nothing from it.
  openIncidents: text("open_incidents", { mode: "json" }).$type<Record<string, string>>().notNull().default({}),
  // Endpoints: since when enough checks failed in a row to alert (null while it is not alerting), and when
  // that was last sent.
  alertingSince: integer("alerting_since"),
  lastAlertedAt: integer("last_alerted_at"),
  // Heartbeats; an endpoint keeps how its last check went in `status` too.
  status: text("status", { enum: HEARTBEAT_STATUSES }).notNull().default("pending"),
  lastPingAt: integer("last_ping_at"),
  // Why it is down: a missed ping or a /fail ping.
  lastFailAt: integer("last_fail_at"),
  // Set by a manual resolve while still down; cleared when it comes back up (or after 24 h).
  quietSince: integer("quiet_since"),
});

// The hysteresis counters of one series of a rule: one row per group. `group_key` is "" for a rule
// without a group-by, else the JSON of the group values. `quiet_since` is set when someone resolves an
// incident by hand while the series still breaches; it holds off a reopen until a healthy tick (or 24 h).
export const alertRuleStates = sqliteTable(
  "alert_rule_states",
  {
    ruleId: text("rule_id").notNull(),
    groupKey: text("group_key").notNull(),
    groupLabel: text("group_label"),
    consecutiveBreaches: integer("consecutive_breaches").notNull().default(0),
    consecutiveHealthy: integer("consecutive_healthy").notNull().default(0),
    lastStatus: text("last_status", { enum: ["breached", "healthy", "skipped"] }),
    lastValue: real("last_value"),
    lastEvaluatedAt: integer("last_evaluated_at"),
    // The last tick this group came back in the query result; old missing groups are dropped.
    lastSeenAt: integer("last_seen_at"),
    quietSince: integer("quiet_since"),
  },
  (table) => [primaryKey({ columns: [table.ruleId, table.groupKey] })],
);

// An endpoint's latest checks, for the bars and conditions the Status page shows. Only the last
// MAX_RESULTS are kept; the hours below remember the rest.
export const endpointResults = sqliteTable("endpoint_results", {
  at: integer("at").primaryKey(),
  ok: integer("ok", { mode: "boolean" }).notNull(),
  status: integer("status").notNull(),
  responseTimeMs: integer("response_time_ms").notNull(),
  error: text("error"),
  conditions: text("conditions", { mode: "json" }).$type<ConditionResult[]>().notNull(),
});

// An endpoint's checks added up per hour (`hour` is its start), kept for 30 days: uptime and response times.
export const endpointHours = sqliteTable("endpoint_hours", {
  hour: integer("hour").primaryKey(),
  checks: integer("checks").notNull(),
  passed: integer("passed").notNull(),
  // Over the checks that got a response, so a timeout does not read as a slow answer.
  responses: integer("responses").notNull(),
  responseTimeSum: integer("response_time_sum").notNull(),
  responseTimeMax: integer("response_time_max").notNull(),
});
