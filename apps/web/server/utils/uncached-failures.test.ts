import { expect, test } from "bun:test";
import { uncachedFailure } from "./uncached-failures";

const immutable = { "cache-control": "public, max-age=31536000, immutable", "x-frame-options": "DENY" };

test("a missing file is not kept by the browser", () => {
  const response = uncachedFailure(new Response(null, { status: 404, headers: immutable }));
  expect(response.status).toBe(404);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(response.headers.get("x-frame-options")).toBe("DENY");
});

test("a file that exists, or has not changed, keeps its cache header", () => {
  for (const status of [200, 304]) {
    const response = new Response(null, { status, headers: immutable });
    expect(uncachedFailure(response)).toBe(response);
  }
});
