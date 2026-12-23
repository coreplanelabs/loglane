const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};

export function buildResponse(status: number, body: Record<string, unknown> | string, headers?: Record<string, string>): Response {
  if (typeof body === "string") return new Response(body, { status, headers: { ...corsHeaders, ...headers } });
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...corsHeaders, ...headers } });
}

export function success(body: Record<string, unknown> | string, status = 200): Response {
  return buildResponse(status, body);
}

export function failure(body: Record<string, unknown> | string, status = 500): Response {
  return buildResponse(status, body);
}
