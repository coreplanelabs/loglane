import { expect, test } from "bun:test";
import type { H3Event } from "h3";
import { forwardToApi } from "./forward";

test("the api worker gets the public https URL, so its same-origin check passes", async () => {
  const seen: Request[] = [];
  const url = "https://logs.example.com/api/auth/login?next=%2F";
  // What Nitro's Cloudflare runtime builds: a Node-like request with no TLS socket, and the Worker's request in the context.
  const headers = { host: "logs.example.com", origin: "https://logs.example.com", "content-type": "application/json" };
  const event = {
    method: "POST",
    path: "/api/auth/login?next=%2F",
    node: { req: { method: "POST", headers, body: '{"email":"a@example.com"}', connection: {} } },
    context: {
      cloudflare: {
        request: new Request(url, { method: "POST" }),
        env: {
          API: {
            fetch: async (request: Request) => {
              seen.push(request);
              return new Response("ok");
            },
          },
        },
      },
    },
  } as unknown as H3Event;

  await forwardToApi(event);

  expect(seen[0]?.url).toBe(url);
  expect(seen[0]?.headers.get("origin")).toBe(new URL(seen[0]?.url ?? "").origin);
  expect(await seen[0]?.text()).toBe('{"email":"a@example.com"}');
});
