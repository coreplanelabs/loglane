import { expect, test } from "bun:test";
import { ApiClient } from "./client";
import { expiryMs, pollForKey, startDeviceSession, TOKEN_PATH } from "./device-flow";
import { CLIError, ExitCode } from "./errors";
import { fakeFetch } from "./test/fakes";

function harness(responses: Array<{ status: number; body: unknown }>, session: { expiresAt: number; interval: number }) {
  let clock = 1_000_000_000_000;
  const sleeps: number[] = [];
  let i = 0;
  const { fetch, calls } = fakeFetch({ [`POST ${TOKEN_PATH}`]: () => responses[Math.min(i++, responses.length - 1)] });
  const client = new ApiClient({ url: "https://l.example.com", fetch });
  const run = () =>
    pollForKey({
      client,
      session: { deviceCode: "dev_1", userCode: "ABCD-EFGH", verificationUrl: "https://l.example.com/cli", expiresAt: clock + session.expiresAt, interval: session.interval },
      now: () => clock,
      sleep: async (ms) => {
        sleeps.push(ms);
        clock += ms;
      },
    });
  return { run, calls, sleeps };
}

const pending = { status: 428, body: { message: "Waiting", data: { code: "authorization_pending" } } };

test("polls every interval until the key is issued", async () => {
  const { run, calls, sleeps } = harness([pending, pending, { status: 200, body: { apiKey: "llk_new", keyId: "tok_1", name: "loglane-cli on box" } }], {
    expiresAt: 600_000,
    interval: 5,
  });
  expect(await run()).toEqual({ apiKey: "llk_new", keyId: "tok_1", name: "loglane-cli on box" });
  expect(sleeps).toEqual([5000, 5000, 5000]);
  expect(calls.map((c) => c.body)).toEqual([{ deviceCode: "dev_1" }, { deviceCode: "dev_1" }, { deviceCode: "dev_1" }]);
  expect(calls[0]?.headers.authorization).toBeUndefined();
});

test("slow_down (429) backs off and keeps polling", async () => {
  const { run, sleeps } = harness([{ status: 429, body: { message: "Slow down", data: { code: "slow_down" } } }, pending, { status: 200, body: { apiKey: "llk_new" } }], {
    expiresAt: 600_000,
    interval: 2,
  });
  expect((await run()).apiKey).toBe("llk_new");
  expect(sleeps).toEqual([2000, 7000, 7000]);
});

test("denied and expired codes are clear errors", async () => {
  const denied = await harness([{ status: 403, body: { message: "Denied", data: { code: "access_denied" } } }], { expiresAt: 60_000, interval: 1 })
    .run()
    .catch((e: CLIError) => e);
  expect(denied).toBeInstanceOf(CLIError);
  expect((denied as CLIError).message).toContain("denied");
  expect((denied as CLIError).exitCode).toBe(ExitCode.AUTH);
  const expired = await harness([{ status: 410, body: { message: "Gone", data: { code: "expired_token" } } }], { expiresAt: 60_000, interval: 1 })
    .run()
    .catch((e: CLIError) => e);
  expect((expired as CLIError).exitCode).toBe(ExitCode.TIMEOUT);
});

test("gives up at expiresAt without polling past it", async () => {
  const h = harness([pending], { expiresAt: 12_000, interval: 5 });
  const error = await h.run().catch((e: CLIError) => e);
  expect((error as CLIError).message).toContain("expired");
  expect(h.calls.length).toBe(3);
});

test("expiresAt may be ms, seconds or ISO", () => {
  expect(expiryMs(1_800_000_000_000, 0)).toBe(1_800_000_000_000);
  expect(expiryMs(1_800_000_000, 0)).toBe(1_800_000_000_000);
  expect(expiryMs("2027-01-15T08:00:00.000Z", 0)).toBe(Date.parse("2027-01-15T08:00:00.000Z"));
});

test("starting a session sends the client name; 429 is a clear error", async () => {
  const ok = fakeFetch({ "POST /api/v1/cli/sessions": { status: 201, body: { deviceCode: "d", userCode: "U", verificationUrl: "https://l/cli", expiresAt: 1, interval: 5 } } });
  const session = await startDeviceSession(new ApiClient({ url: "https://l.example.com", fetch: ok.fetch }), "loglane-cli on box");
  expect(session.userCode).toBe("U");
  expect(ok.calls[0]?.body).toEqual({ clientName: "loglane-cli on box" });
  const busy = fakeFetch({ "POST /api/v1/cli/sessions": { status: 429, body: { message: "Slow down", data: { code: "slow_down" } } } });
  const error = await startDeviceSession(new ApiClient({ url: "https://l.example.com", fetch: busy.fetch }), "x").catch((e: CLIError) => e);
  expect((error as CLIError).message).toContain("Too many");
});
