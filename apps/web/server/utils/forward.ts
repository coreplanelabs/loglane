import type { H3Event } from "h3";
import { getRequestURL, getRequestHeaders, readRawBody } from "h3";

interface ApiBinding {
  fetch(request: Request): Promise<Response>;
}

// Hop-by-hop headers belong to one connection and must not be forwarded.
const HOP_BY_HOP = new Set(["connection", "keep-alive", "transfer-encoding", "upgrade", "proxy-connection", "te", "trailer", "host"]);

// Forwards the request as it came (method, headers with the cookie and Cf-Access-Jwt-Assertion, body, URL)
// to the api worker. In production that is the API service binding; under `nuxt dev`, where there is no
// binding, it is LOGLANE_API_URL (default http://localhost:8787, the api worker's `wrangler dev`).
export async function forwardToApi(event: H3Event): Promise<Response> {
  const url = getRequestURL(event, { xForwardedHost: false, xForwardedProto: false });
  const method = event.method;
  const headers = new Headers();
  for (const [name, value] of Object.entries(getRequestHeaders(event))) {
    if (value !== undefined && !HOP_BY_HOP.has(name.toLowerCase())) headers.set(name, value);
  }
  const body = method === "GET" || method === "HEAD" ? undefined : ((await readRawBody(event, false)) as BodyInit | undefined);

  const cloudflare = event.context.cloudflare as { env?: { API?: ApiBinding }; request?: Request } | undefined;
  const binding = cloudflare?.env?.API;
  if (binding) {
    // The api worker sees the public URL, so its same-origin check and its cookie's Secure flag match the browser's.
    // It comes from the Worker's own request: inside Nitro's Cloudflare runtime getRequestURL always says http.
    return binding.fetch(new Request(cloudflare?.request?.url ?? url.toString(), { method, headers, body, redirect: "manual" }));
  }

  const base = process.env.LOGLANE_API_URL ?? "http://localhost:8787";
  const target = new URL(url.pathname + url.search, base);
  // Local dev: the api worker compares Origin with its own URL, so the Origin follows the request to it.
  if (headers.has("origin")) headers.set("origin", target.origin);
  headers.set("x-forwarded-host", url.host);
  // Ask for an uncompressed answer: Node's fetch decodes gzip and br but not zstd, which Cloudflare
  // picks when the browser offers it. Nuxt's dev server compresses for the browser anyway.
  headers.set("accept-encoding", "identity");
  try {
    const response = await fetch(target, { method, headers, body, redirect: "manual" });
    // Node's fetch has already decompressed the body, so its encoding and length no longer describe it.
    const out = new Headers(response.headers);
    out.delete("content-encoding");
    out.delete("content-length");
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers: out });
  } catch {
    return new Response(JSON.stringify({ message: `Loglane could not reach the api worker at ${base}.` }), { status: 502, headers: { "content-type": "application/json" } });
  }
}
