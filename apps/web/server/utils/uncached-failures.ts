// Files under /_nuxt/ are served to be kept for a year, and the header that says so is also on the 404
// for a file that is missing. While a deploy rolls out, a page can ask for a file its server does not have yet: a
// browser that kept that 404 would fail to load the console until its cache was cleared.
export function uncachedFailure(response: Response): Response {
  if (response.status < 400 || !response.headers.has("cache-control")) return response;
  const headers = new Headers(response.headers);
  headers.set("cache-control", "no-store");
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}
