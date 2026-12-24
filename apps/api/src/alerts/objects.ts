import type { AlertRuleState, AlertState, EndpointView } from "@loglane/durable-alerts/operations/alert";
import { type DurableAlertEnv, getAlertStub } from "@loglane/durable-alerts/stub";
import type { AlertRule, AlertRuleDefinition, EndpointDefinition, HeartbeatDefinition, HeartbeatMonitor } from "@loglane/durable-workspaces/operations/alerts";

// The api's side of each alert's DurableAlert. The workspace's object holds the definition (what a person
// edits); the alert's object holds its schedule and what every evaluation or ping changes. Routes merge the
// two: the definition always comes from the workspace, the status from the alert. An alert whose object
// was never configured (a configure that failed after the workspace write) is configured on first read.

type RuleState = Extract<AlertState, { kind: "rule" }>;
type HeartbeatAlertState = Extract<AlertState, { kind: "heartbeat" }>;

export async function configureRule(env: DurableAlertEnv, workspaceId: string, rule: AlertRuleDefinition): Promise<{ rule: AlertRule; states: AlertRuleState[] }> {
  const state = (await getAlertStub(env, workspaceId, rule.id).configure({ kind: "rule", workspaceId, rule })) as RuleState;
  return { rule: { ...rule, lastEvaluatedAt: state.rule.lastEvaluatedAt, lastError: state.rule.lastError }, states: state.states };
}

export async function configureHeartbeat(env: DurableAlertEnv, workspaceId: string, heartbeat: HeartbeatDefinition): Promise<HeartbeatMonitor> {
  const state = (await getAlertStub(env, workspaceId, heartbeat.id).configure({ kind: "heartbeat", workspaceId, heartbeat })) as HeartbeatAlertState;
  return mergeHeartbeat(heartbeat, state);
}

const mergeHeartbeat = (heartbeat: HeartbeatDefinition, state: HeartbeatAlertState): HeartbeatMonitor => ({
  ...heartbeat,
  status: state.heartbeat.status,
  lastPingAt: state.heartbeat.lastPingAt,
  lastFailAt: state.heartbeat.lastFailAt,
  quietSince: state.heartbeat.quietSince,
});

export async function ruleWithState(env: DurableAlertEnv, workspaceId: string, rule: AlertRuleDefinition): Promise<{ rule: AlertRule; states: AlertRuleState[] }> {
  const state = await getAlertStub(env, workspaceId, rule.id).getState();
  if (state?.kind !== "rule") return configureRule(env, workspaceId, rule);
  return { rule: { ...rule, lastEvaluatedAt: state.rule.lastEvaluatedAt, lastError: state.rule.lastError }, states: state.states };
}

export async function heartbeatWithState(env: DurableAlertEnv, workspaceId: string, heartbeat: HeartbeatDefinition): Promise<HeartbeatMonitor> {
  const state = await getAlertStub(env, workspaceId, heartbeat.id).getState();
  if (state?.kind !== "heartbeat") return configureHeartbeat(env, workspaceId, heartbeat);
  return mergeHeartbeat(heartbeat, state);
}

// The endpoint's object takes a copy, and checks it straight away when it is new or asks something else.
export async function configureEndpoint(env: DurableAlertEnv, workspaceId: string, endpoint: EndpointDefinition): Promise<void> {
  await getAlertStub(env, workspaceId, endpoint.id).configure({ kind: "endpoint", workspaceId, endpoint });
}

export async function endpointWithState(
  env: DurableAlertEnv,
  workspaceId: string,
  endpoint: EndpointDefinition,
  options: { results: number; hours: boolean },
): Promise<EndpointView> {
  const object = getAlertStub(env, workspaceId, endpoint.id);
  const read = () => object.endpointView({ ...options, now: Date.now() });
  let view = await read();
  if (!view) {
    await configureEndpoint(env, workspaceId, endpoint);
    view = await read();
  }
  if (!view) throw new Error(`Endpoint ${endpoint.id} has no object`);
  return { ...view, endpoint: { ...endpoint, status: view.endpoint.status, lastCheckedAt: view.endpoint.lastCheckedAt, alertingSince: view.endpoint.alertingSince } };
}

// The rule, heartbeat or endpoint was deleted: its object stops its schedule and forgets everything.
export async function removeAlert(env: DurableAlertEnv, workspaceId: string, alertId: string): Promise<void> {
  await getAlertStub(env, workspaceId, alertId).remove();
}

// After a person resolves an incident by hand: a series that still breaches stays quiet for a while.
export async function quietAfterManualResolve(env: DurableAlertEnv, workspaceId: string, incident: { sourceId: string; groupKey: string; status: string }, at: number) {
  if (incident.status !== "resolved") return;
  const object = getAlertStub(env, workspaceId, incident.sourceId);
  await object.setOpenIncident(incident.groupKey, null);
  await object.setQuiet(incident.groupKey, at);
}
