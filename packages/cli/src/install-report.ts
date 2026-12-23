// Counts self-hosted deployments: when `install` or `deploy` ends, one request says that it did. It holds a random id
// kept in loglane.config.json, the command, whether it finished and the CLI's version, and nothing about the deployment
// or what it stores.
import type { LoglaneConfig } from "./config";

const ENDPOINT = "https://api.polylane.com/v1/telemetry/loglane";
const TIMEOUT_MS = 2000;

export interface InstallReport {
  installId: string;
  command: "install" | "deploy";
  outcome: "completed" | "failed";
  version: string;
}

type Env = Record<string, string | undefined>;

const off = (value: string | undefined) => value !== undefined && ["", "0", "false", "no", "off"].includes(value.toLowerCase());

/** Off with DO_NOT_TRACK=1 or LOGLANE_TELEMETRY=0, in CI, and for Loglane Cloud's own deployment. */
export function reportsInstalls(env: Env, config: Pick<LoglaneConfig, "polylaneEventsService"> | null): boolean {
  if (env.DO_NOT_TRACK !== undefined && !off(env.DO_NOT_TRACK)) return false;
  if (off(env.LOGLANE_TELEMETRY)) return false;
  if (env.CI !== undefined && !off(env.CI)) return false;
  return !config?.polylaneEventsService;
}

export const REPORT_NOTICE =
  "Loglane counts installs: when this ends, it sends a random id, the command, whether it finished and Loglane's version. Nothing else.\nTo turn that off, set LOGLANE_TELEMETRY=0 or DO_NOT_TRACK=1.";

/** Best effort: a report that is refused, fails or takes over two seconds is dropped. */
export async function reportInstall(report: InstallReport, env: Env = process.env, send: typeof fetch = fetch): Promise<void> {
  try {
    await send(env.LOGLANE_TELEMETRY_ENDPOINT || ENDPOINT, {
      method: "POST",
      headers: { "content-type": "application/json", "user-agent": `loglane-cli/${report.version}` },
      body: JSON.stringify({ event: "loglane.installation", installId: report.installId, command: report.command, outcome: report.outcome, version: report.version }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    // Counting must never change what the command did.
  }
}
