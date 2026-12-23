import type { Entry } from "@loglane/telemetry/models";
import { createHash } from "node:crypto";

export function getFingerprint(workspaceId: string, entry: Entry): string {
  const data = [workspaceId, entry._service, entry._errorTemplate || entry._error].join("#");
  return createHash("md5").update(data).digest("hex");
}
