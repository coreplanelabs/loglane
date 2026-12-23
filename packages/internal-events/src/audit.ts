import type { BaseInternalEvent } from "./envelope";

export { AUDIT_DATASET } from "@loglane/telemetry/datasets";

// The service the audit trail's events are filed under in the explorer.
export const AUDIT_SERVICE = "loglane";

const FAILURES: ReadonlySet<string> = new Set(["user.login_failed", "alert_notification.failed", "retention_run.failed", "mcp_tool.denied"]);

// Failures read as errors and warnings, so the audit trail's own error views and alerts work on them.
export function auditLevel(event: BaseInternalEvent): "info" | "warn" | "error" {
  if (FAILURES.has(event.type)) return event.type === "user.login_failed" || event.type === "mcp_tool.denied" ? "warn" : "error";
  if (event.data.ok === false) return "error";
  return "info";
}

// Who did it, in words: the person's email when Loglane knows it, otherwise what acted.
export function auditActorLabel(event: BaseInternalEvent): string {
  const actor = event.actor;
  if (actor.type === "user" || actor.type === "api_key") return actor.email || actor.name || actor.id;
  return actor.type;
}

// One event in the workspace's loglane-audit dataset. The whole event is kept, unscrubbed: it is the
// workspace's own data, and an audit trail without who and from where is no audit trail. The dataset's
// scrubbing settings still apply at ingest, as for any dataset.
export function auditRecord(event: BaseInternalEvent): Record<string, unknown> {
  return {
    timestamp: event.timestamp ?? Date.now(),
    message: `${auditActorLabel(event)} ${event.type}`,
    level: auditLevel(event),
    service: AUDIT_SERVICE,
    event: { id: event.id, type: event.type, origin: event.origin, originVersion: event.originVersion ?? null, deduplicationId: event.deduplicationId ?? null },
    actor: event.actor,
    resource: event.resource,
    context: event.context,
    data: event.data,
  };
}
