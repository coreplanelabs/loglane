import { getAlertStub } from "@loglane/durable-alerts/stub";
import { findPublicLink } from "@loglane/store/public-links";
import type { IngestBindings } from "./bindings";

// Heartbeat pings: a cron job or any periodic task calls its monitor's URL when it runs.
//   events.<domain>/hb/<token>        or  /events/hb/<token>, /hb/<token> elsewhere
//   .../hb/<token>/fail               reports a failure, which marks the monitor down at once
// GET and POST both work, so `curl <url>` is enough. The DO index maps the token to its workspace and
// heartbeat, whose own DurableAlert records the ping and moves its deadline; the workspace's object is not
// woken by pings.

const PATH = /^\/hb\/([A-Za-z0-9_-]{8,128})(\/fail)?\/?$/;

export function matchHeartbeat(request: Request): { token: string; fail: boolean } | null {
  const url = new URL(request.url);
  if (url.hostname.startsWith("otel.") || url.hostname.startsWith("otel-grpc.")) return null;
  const path = url.pathname.startsWith("/events/") ? url.pathname.slice("/events".length) : url.pathname;
  const match = PATH.exec(path);
  if (!match) return null;
  return { token: match[1] as string, fail: Boolean(match[2]) };
}

const json = (body: unknown, status: number) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

export async function handleHeartbeat(
  request: Request,
  env: Pick<IngestBindings, "DB" | "DO_INDEX" | "DurableAlert" | "TOKEN_RATE_LIMITER">,
  ping: { token: string; fail: boolean },
): Promise<Response> {
  if (request.method !== "GET" && request.method !== "POST" && request.method !== "HEAD") return json({ message: "Use GET or POST." }, 405);
  if (env.TOKEN_RATE_LIMITER) {
    const { success } = await env.TOKEN_RATE_LIMITER.limit({ key: `hb:${ping.token}` });
    if (!success) return json({ message: "Too many pings." }, 429);
  }
  const link = await findPublicLink(env, ping.token, "heartbeat");
  const monitor = link ? await getAlertStub(env, link.workspaceId, link.resourceId).ping({ fail: ping.fail, at: Date.now(), token: ping.token }) : null;
  // Unknown and disabled monitors look the same, so a token cannot be probed.
  if (!monitor) return json({ message: "No heartbeat monitor with this token, or it is disabled." }, 404);
  return json({ ok: true, status: monitor.status }, 200);
}
