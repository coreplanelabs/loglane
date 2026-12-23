import type { AttributesAsObject, PlainValue } from "./shared";

export interface OtelAttribution {
  service: string | undefined;
  entrypoint: string;
  provider: string | undefined;
  account: string | undefined;
  region: string | undefined;
  requestId: string | undefined;
}

export function attributeOtel(attributes: AttributesAsObject): OtelAttribution {
  return {
    service: stringOrUndefined(attributes["service.name"]),
    entrypoint: String(attributes["service.namespace"] || attributes["service.entrypoint"] || attributes["aws.ecs.task.family"] || attributes["faas.name"] || ""),
    provider: stringOrUndefined(attributes["cloud.provider"]),
    account: stringOrUndefined(attributes["cloud.account_id"] || attributes["cloud.account.id"]),
    region: stringOrUndefined(attributes["cloud.region"] || attributes["aws.region"]),
    requestId: stringOrUndefined(attributes.requestId || attributes.request_id || attributes["cloudflare.invocation_id"] || attributes["faas.execution"]),
  };
}

function stringOrUndefined(value: PlainValue | undefined): string | undefined {
  return value === undefined || value === "" ? undefined : String(value);
}
