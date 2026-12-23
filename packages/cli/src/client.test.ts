import { expect, test } from "bun:test";
import { ApiClient, buildRequest, buildUrl } from "./client";
import { ApiError, ExitCode, mapApiError } from "./errors";
import { fakeFetch } from "./test/fakes";

test("requests carry the bearer key and JSON, and skip empty query values", () => {
  expect(buildUrl("https://l.example.com/", "/api/v1/issues", { status: "open", q: undefined, limit: 5 })).toBe("https://l.example.com/api/v1/issues?status=open&limit=5");
  const { url, init } = buildRequest({ url: "https://l.example.com", apiKey: "llk_x" }, { method: "POST", path: "/api/v1/queries", body: { name: "a" } });
  expect(url).toBe("https://l.example.com/api/v1/queries");
  expect(init.headers).toMatchObject({ authorization: "Bearer llk_x", "content-type": "application/json" });
  expect(init.body).toBe('{"name":"a"}');
  const anonymous = buildRequest({ url: "https://l.example.com", apiKey: "llk_x" }, { path: "/api/health", noAuth: true });
  expect((anonymous.init.headers as Record<string, string>).authorization).toBeUndefined();
});

test("errors keep the server's message and map to exit codes", () => {
  const conflict = mapApiError(409, { message: "Changed since you read it.", data: { code: "version_conflict" } });
  expect(conflict.message).toBe("Changed since you read it.");
  expect(conflict.code).toBe("version_conflict");
  expect(conflict.hint).toContain("again");
  expect(mapApiError(401, { message: "Unauthorized" }).exitCode).toBe(ExitCode.AUTH);
  expect(mapApiError(429, {}).exitCode).toBe(ExitCode.QUOTA);
  const invalid = mapApiError(400, { message: "Bad Request", issues: [{ path: ["timeframe", "from"], message: "Required" }] });
  expect(invalid.exitCode).toBe(ExitCode.USAGE);
  expect(invalid.message).toContain("timeframe.from: Required");
});

test("the client throws ApiError on failure and refuses an HTML page", async () => {
  const { fetch, calls } = fakeFetch({ "GET /api/v1/settings": { status: 403, body: { message: "MCP keys can only query telemetry." } }, "GET /html": { body: undefined } });
  const client = new ApiClient({ url: "https://l.example.com", apiKey: "llk_x", fetch });
  const error = await client.get("/api/v1/settings").catch((e: unknown) => e);
  expect(error).toBeInstanceOf(ApiError);
  expect((error as ApiError).message).toBe("MCP keys can only query telemetry.");
  expect(calls[0]?.headers.authorization).toBe("Bearer llk_x");
  const html = new ApiClient({ url: "https://l.example.com", fetch: async () => new Response("<!doctype html><html>", { status: 200 }) });
  await expect(html.get("/api/v1/settings")).rejects.toThrow("web page");
});
