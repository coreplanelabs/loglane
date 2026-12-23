import { expect, test } from "bun:test";
import { obfuscateBlockedField } from "./blocked";

test("scrubs secrets under common names, in any case, nested or as a header", () => {
  const scrubbed = obfuscateBlockedField({
    password: "hunter2",
    "user.Password": "hunter2",
    token: "abc123",
    clientSecret: "s3cr3t",
    "aws.secret_access_key": "wJalrXUtnFEMI",
    "headers.authorization": "Bearer eyJhbGciOi",
    "http.request.header.cookie.0": "sid=42",
    "http.response.header.set-cookie": "sid=42",
    "headers.x-auth-token": "abc",
    "db.connection_string": "postgres://user:pass@host/db",
    "payment.card_number": "4242424242424242",
    "payment.cvc": "123",
    "config.privateKey": "-----BEGIN PRIVATE KEY-----",
    refreshToken: "r1",
  });
  for (const [key, value] of Object.entries(scrubbed)) expect([key, value]).toEqual([key, expect.stringMatching(/^\*+$/)]);
  expect(scrubbed.password).toBe("*******");
  expect(scrubbed["config.privateKey"]).toBe("*".repeat(16));
});

test("keeps fields that only look like secrets, and the ids that group events", () => {
  const kept = {
    "gen_ai.usage.input_tokens": 1200,
    "session.id": "s_1",
    requestId: "req_8f2c",
    traceId: "5f0c3b7e2d41a9c3e8f6b2a1d0c9e8f3",
    "user.id": "u_1",
    tokenizer: "cl100k",
    message: "Login failed for this password reset",
    "http.route": "/api/auth/callback",
  };
  expect(obfuscateBlockedField({ ...kept })).toEqual(kept);
});

test("leaves empty values as they are", () => {
  expect(obfuscateBlockedField({ password: "" })).toEqual({ password: "" });
});

test("string values keep their quotes, spacing and newlines; colour codes go", async () => {
  const { escapeSpecialCharacters } = await import("./ingest");
  expect(escapeSpecialCharacters("reading 'price'\n    at a (x.ts:1:2)" as string)).toBe("reading 'price'\n    at a (x.ts:1:2)");
  expect(escapeSpecialCharacters("\u001b[31mred\u001b[0m" as string)).toBe("red");
});

test("only trailing backslashes are cut, and a long run of them is quick", async () => {
  const { escapeSpecialCharacters } = await import("./ingest");
  expect(escapeSpecialCharacters("C:\\logs\\\\" as string)).toBe("C:\\logs");
  const hostile = `${"\\".repeat(200_000)}x`;
  const start = performance.now();
  expect(escapeSpecialCharacters(hostile)).toBe(hostile);
  expect(performance.now() - start).toBeLessThan(1_000);
});
