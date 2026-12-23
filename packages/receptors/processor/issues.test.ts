import { describe, expect, test } from "bun:test";
import { deterministicId } from "@loglane/core";
import type { Entry } from "@loglane/telemetry/models";
import { getWorkspaceStub } from "@loglane/durable-workspaces/stub";
import { fakeWorkspaceNamespace } from "../../durable-workspaces/test/fake-namespace";
import {
  aggregateOccurrences,
  annotateIssues,
  computeFingerprint,
  culpritOf,
  type ErrorDetails,
  errorDetails,
  fingerprintInputs,
  issueIdFor,
  messageSignature,
  normalizeFrame,
  recordIssues,
} from "./issues";
import { entryToLakeRow } from "./lake";

const WS = "ws_00000000000000000000000000000001";

const nodeStack = (line: number, id = "42") => `TypeError: Cannot read properties of undefined (reading 'id')
    at getUser (/app/src/users.ts:${line}:18)
    at async handler (/app/src/routes/users.ts:${line + 10}:5)
    at Router.handle (/app/node_modules/express/lib/router/index.js:284:7)
    at process.processTicksAndRejections (node:internal/process/task_queues:95:5)
    at loadAccount (/app/src/accounts.ts:${line + 3}:2)
    at main (/app/src/index.ts:1:1) user ${id}`;

const details = (overrides: Partial<ErrorDetails> = {}): ErrorDetails => ({
  service: "api",
  exceptionType: "TypeError",
  message: "Cannot read properties of undefined (reading 'id')",
  stacktrace: nodeStack(42),
  ...overrides,
});

describe("message signature", () => {
  test("redacts ids, numbers, emails, urls and quoted values", () => {
    expect(messageSignature("User 123 not found")).toBe("User <n> not found");
    expect(messageSignature("Order 3f2b8c1e-0f6b-4bb2-9b39-9d3a7c1c2f10 failed")).toBe("Order <uuid> failed");
    expect(messageSignature("Deleting deadbeef1234 at 0x7ffe")).toBe("Deleting <hex> at <hex>");
    expect(messageSignature("Invite to jane.doe+x@example.com bounced")).toBe("Invite to <email> bounced");
    expect(messageSignature("fetch https://api.example.com/v1/users?id=7 failed")).toBe("fetch <url> failed");
    expect(messageSignature(`Key "user:9" missing`)).toBe(`Key "<str>" missing`);
    expect(messageSignature("Table 'checkout_events' doesn't exist")).toBe("Table '<str>' doesn't exist");
  });

  test("keeps the words, the first line only, a bounded length, and drops the type prefix", () => {
    expect(messageSignature("connection refused\n    at x (/a.js:1:1)")).toBe("connection refused");
    expect(messageSignature("x".repeat(500))).toHaveLength(120);
    expect(messageSignature("TypeError: boom", "TypeError")).toBe(messageSignature("boom", "TypeError"));
    // Words that look like hex are left alone; only runs with digits are ids.
    expect(messageSignature("decade facade")).toBe("decade facade");
  });
});

describe("frames", () => {
  test("strips line and column numbers, origins, bundle hashes and addresses", () => {
    expect(normalizeFrame("    at getUser (/app/src/users.ts:42:18)")).toBe("at getUser (/app/src/users.ts)");
    expect(normalizeFrame("    at x (https://cdn.example.com/assets/index-Bq3x9KdA.js:1:2345)")).toBe("at x (/assets/index.js)");
    expect(normalizeFrame('  File "/app/main.py", line 42, in get_user')).toBe('File "/app/main.py" in get_user');
    expect(normalizeFrame("    /app/main.go:42 +0x1d")).toBe("/app/main.go");
  });

  test("the culprit is the top in-app frame", () => {
    expect(culpritOf(nodeStack(42))).toBe("getUser (/app/src/users.ts)");
    const libraryOnly = "Error: x\n    at Router.handle (/app/node_modules/express/lib/router.js:1:1)";
    expect(culpritOf(libraryOnly)).toBe("Router.handle (/app/node_modules/express/lib/router.js)");
    expect(culpritOf(null)).toBeNull();
  });

  test("uses the top three in-app frames, skipping dependencies and the runtime", () => {
    const inputs = fingerprintInputs(WS, details());
    expect(inputs.slice(3, 6)).toEqual(["at getUser (/app/src/users.ts)", "at async handler (/app/src/routes/users.ts)", "at loadAccount (/app/src/accounts.ts)"]);
  });

  test("reads Python stacks from the raise site", () => {
    const python = `Traceback (most recent call last):
  File "/usr/lib/python3.11/site-packages/flask/app.py", line 10, in wsgi_app
  File "/app/views.py", line 20, in index
  File "/app/models.py", line 30, in load
KeyError: 'user'`;
    expect(culpritOf(python)).toBe('File "/app/models.py" in load');
  });
});

describe("fingerprint", () => {
  test("the same error with different ids, numbers and line numbers groups together", () => {
    const a = computeFingerprint(WS, details({ message: "User 12 not found (req 3f2b8c1e-0f6b-4bb2-9b39-9d3a7c1c2f10)", stacktrace: nodeStack(42, "1") }));
    const b = computeFingerprint(WS, details({ message: "User 9876 not found (req 11111111-2222-4333-8444-555555555555)", stacktrace: nodeStack(57, "2") }));
    expect(a).toBe(b);
    expect(a).toMatch(/^[0-9a-f]{40}$/);
  });

  test("a different type, service, message or code path is a different issue", () => {
    const base = computeFingerprint(WS, details());
    expect(computeFingerprint(WS, details({ exceptionType: "RangeError" }))).not.toBe(base);
    expect(computeFingerprint(WS, details({ service: "worker" }))).not.toBe(base);
    expect(computeFingerprint(WS, details({ message: "Connection reset" }))).not.toBe(base);
    expect(computeFingerprint(WS, details({ stacktrace: nodeStack(42).replace("getUser", "getTeam") }))).not.toBe(base);
  });

  test("dependency frames do not split an issue", () => {
    const upgraded = nodeStack(42).replace("router/index.js:284:7", "router/layer.js:95:5");
    expect(computeFingerprint(WS, details({ stacktrace: upgraded }))).toBe(computeFingerprint(WS, details()));
  });

  test("the same error in two workspaces is two issues", () => {
    const other = computeFingerprint("ws_00000000000000000000000000000002", details());
    expect(other).not.toBe(computeFingerprint(WS, details()));
    expect(issueIdFor(other)).not.toBe(issueIdFor(computeFingerprint(WS, details())));
  });

  test("the issue id matches deterministicId('issue', fingerprint)", async () => {
    const fingerprint = computeFingerprint(WS, details());
    expect(issueIdFor(fingerprint)).toBe(await deterministicId("issue", fingerprint));
  });
});

const entry = (overrides: Partial<Entry>): Entry => ({ _timestamp: 1_000, _insertId: "i", _dataset: "d", _source: {}, _service: "api", ...overrides });

describe("what counts as an error", () => {
  test("an entry with _error", () => {
    expect(errorDetails(entry({ _type: "http", _error: "TypeError: boom" }))).toMatchObject({ exceptionType: "TypeError", message: "boom" });
    expect(errorDetails(entry({ _type: "http", _error: "payment declined" }))).toMatchObject({ exceptionType: "Error", message: "payment declined" });
    expect(errorDetails(entry({ _type: "http" }))).toBeUndefined();
  });

  test("an exception span event", () => {
    const event = entry({
      _type: "span_event",
      _spanId: "s1",
      _traceId: "t1",
      _source: { message: "exception", "attributes.exception.type": "ValueError", "attributes.exception.message": "bad", "attributes.exception.stacktrace": nodeStack(1) },
    });
    expect(errorDetails(event)).toMatchObject({ exceptionType: "ValueError", message: "bad" });
    expect(errorDetails(event)?.stacktrace).toContain("getUser");
    expect(errorDetails(entry({ _type: "span_event", _source: { message: "cache miss" } }))).toBeUndefined();
  });

  test("a log carrying exception.* or an error level with a message", () => {
    expect(errorDetails(entry({ _type: "log", _logLevel: "info", _source: { "exception.type": "TimeoutError" } }))).toMatchObject({ exceptionType: "TimeoutError" });
    expect(errorDetails(entry({ _type: "log", _logLevel: "error", _error: "db down" }))).toMatchObject({ message: "db down" });
    expect(errorDetails(entry({ _type: "log", _logLevel: "error", _error: "error log" }))).toBeUndefined();
  });

  test("a stack printed into the message is split off", () => {
    const got = errorDetails(entry({ _type: "http", _error: nodeStack(3) }));
    expect(got).toMatchObject({ exceptionType: "TypeError", message: "Cannot read properties of undefined (reading 'id')" });
    expect(got?.stacktrace).toContain("at getUser");
  });

  test("an error span counts only with an exception or a real message, and not twice with its event", () => {
    expect(errorDetails(entry({ _type: "span", _error: "Span status error" }))).toBeUndefined();
    expect(errorDetails(entry({ _type: "span", _error: "HTTP 404", _statusCode: 404 }))).toBeUndefined();
    expect(errorDetails(entry({ _type: "span", _error: "HTTP 503", _statusCode: 503 }))).toBeUndefined();
    expect(errorDetails(entry({ _type: "span", _error: "upstream refused" }))).toMatchObject({ message: "upstream refused" });
    expect(errorDetails(entry({ _type: "span", _source: { "exception.type": "IOError" }, _error: "Span status error" }))).toMatchObject({ exceptionType: "IOError" });
    expect(errorDetails(entry({ _type: "span", _spanId: "s1", _error: "bad" }), new Set(["s1"]))).toBeUndefined();
  });
});

describe("annotate and record", () => {
  const exceptionEvent = (timestamp: number, user: number) =>
    entry({
      _timestamp: timestamp,
      _type: "span_event",
      _traceId: `t${timestamp}`,
      _spanId: `s${timestamp}`,
      _source: { message: "exception", "attributes.exception.type": "NotFound", "attributes.exception.message": `user ${user} missing` },
    });

  test("sets the issue id in the lake's issueId column, not as an attribute, once per span", () => {
    const span = entry({ _type: "span", _spanId: "s1000", _traceId: "t1000", _error: "user 1 missing" });
    const event = exceptionEvent(1_000, 1);
    const ok = entry({ _type: "span", _spanId: "s2" });
    const occurrences = annotateIssues(WS, [span, event, ok]);
    expect(occurrences).toHaveLength(1);
    expect(span._issueId).toBeUndefined();
    expect(ok._issueId).toBeUndefined();
    const id = event._issueId;
    expect(id).toMatch(/^iss_[0-9a-f]{24}$/);
    const row = entryToLakeRow({ workspaceId: WS, entry: event, dataset: "traces" });
    expect(row.issueId).toBe(id);
    expect(row.attrNames.some((name) => name.includes("issue"))).toBe(false);
  });

  test("aggregates per fingerprint with the newest sample, and caps distinct issues", () => {
    const occurrences = annotateIssues(WS, [exceptionEvent(3_000, 1), exceptionEvent(1_000, 2), exceptionEvent(2_000, 3)]);
    const [batch] = aggregateOccurrences("traces", occurrences);
    expect(batch).toMatchObject({ count: 3, firstSeenAt: 1_000, lastSeenAt: 3_000, traceId: "t3000", message: "user 1 missing" });
    const distinct = annotateIssues(WS, [entry({ _error: "a" }), entry({ _error: "b" }), entry({ _error: "c" })]);
    expect(aggregateOccurrences("traces", distinct, 2)).toHaveLength(2);
  });

  test("records issues in the workspace's object, and does nothing without the binding", async () => {
    const env = { DurableWorkspace: fakeWorkspaceNamespace() as never };
    const occurrences = annotateIssues(WS, [exceptionEvent(1_000, 1), exceptionEvent(2_000, 2)]);
    await recordIssues(env, WS, "traces", occurrences);
    await recordIssues(env, WS, "traces", annotateIssues(WS, [exceptionEvent(3_000, 3)]));
    const workspace = getWorkspaceStub(env, WS);
    const issue = await workspace.issues.getIssue(occurrences[0]?.id as string);
    expect(issue).toMatchObject({ count: 3, dataset: "traces", service: "api", exceptionType: "NotFound", lastTraceId: "t3000", status: "open" });
    expect((await workspace.issues.listIssues()).issues).toHaveLength(1);
    expect((await getWorkspaceStub(env, "ws_00000000000000000000000000000002").issues.listIssues()).issues).toHaveLength(0);
    await recordIssues({}, WS, "traces", occurrences);
  });
});
