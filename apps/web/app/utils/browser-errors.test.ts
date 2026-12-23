import { expect, test } from "bun:test";
import { sanitizeBrowserError } from "./browser-errors";

test("a browser error keeps the fault and drops tokens, query strings and who was signed in", () => {
  expect(
    sanitizeBrowserError({
      type: undefined,
      user: { email: "a@example.com" },
      breadcrumbs: [{ message: "typed a secret" }],
      extra: { body: "private" },
      request: { url: "https://logs.example.com/share/s3cret?tab=1#x", headers: { "User-Agent": "UA", Referer: "https://logs.example.com/share/s3cret" } },
      exception: {
        values: [{ type: "FetchError", value: '[GET] "/api/v1/shares/s3cret?code=abc": 500 with lli_abc-1', stacktrace: { frames: [{ filename: "app.js", lineno: 1 }] } }],
      },
    }),
  ).toEqual({
    type: undefined,
    request: { url: "https://logs.example.com/share/[REDACTED]", headers: { "User-Agent": "UA" } },
    exception: {
      values: [
        { type: "FetchError", value: '[GET] "/api/v1/shares/[REDACTED]?code=[REDACTED]": 500 with [REDACTED]', stacktrace: { frames: [{ filename: "app.js", lineno: 1 }] } },
      ],
    },
  });
});
