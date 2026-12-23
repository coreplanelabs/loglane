import { describe, expect, test } from "bun:test";
import { messageTemplate } from "@loglane/receptors/processor/templates";
import { summarizeTokens, tokenSlots, tokenValueFilter, tokenValues } from "./pattern-tokens";

describe("tokenValues", () => {
  test("reads what each placeholder stood for", () => {
    const pattern = "GET /v1/orders/<n>/items <n> <n>ms user=<*>";
    const values = tokenValues(pattern, tokenSlots(pattern), "GET /v1/orders/10412/items 200 87ms user=carol");
    expect([...(values ?? [])]).toEqual([
      [1, "10412"],
      [2, "200"],
      [3, "87"],
      [4, "carol"],
    ]);
  });

  test("reads quoted values with spaces in them", () => {
    const pattern = 'Rejected login for <*>: "<str>", attempt <n> of <n>';
    const values = tokenValues(pattern, tokenSlots(pattern), 'Rejected login for bob: "invalid password", attempt 2 of 5');
    expect(values?.get(1)).toBe("bob");
    expect(values?.get(2)).toBe("invalid password");
    expect(values?.get(3)).toBe("2");
  });

  test("returns null when the message does not line up", () => {
    const pattern = "User <*> signed in";
    expect(tokenValues(pattern, tokenSlots(pattern), "User")).toBeNull();
    expect(tokenValues(pattern, tokenSlots(pattern), "Robot x signed out")).not.toBeNull();
    const slotted = "Order <n> paid";
    expect(tokenValues(slotted, tokenSlots(slotted), "Order abc paid")?.get(1)).toBe("abc");
  });

  test("lines up with every template ingest writes", () => {
    for (const message of [
      "Timeout after 3012 ms calling https://x.io/a?b=1",
      'key "a b" missing at 10.0.0.1:80, retry 3',
      "Job send-receipt-10400 finished in 0.81s queue=receipts",
    ]) {
      const pattern = messageTemplate(message);
      expect(tokenValues(pattern, tokenSlots(pattern), message)).not.toBeNull();
    }
  });
});

describe("summarizeTokens", () => {
  test("counts each placeholder's values with their share and p90 duration", () => {
    const rows = [
      { text: "user alice took 10ms", durationMs: 10 },
      { text: "user alice took 30ms", durationMs: 30 },
      { text: "user bob took 20ms", durationMs: 20 },
      { text: "nothing like it", durationMs: null },
    ];
    const result = summarizeTokens("user <*> took <n>ms", "messageTemplate", rows);
    expect(result.sampled).toBe(4);
    expect(result.matched).toBe(3);
    const [user, took] = result.tokens;
    expect(user?.placeholder).toBe("<*>");
    expect(user?.distinct).toBe(2);
    expect(user?.values.map((v) => [v.value, v.count, Number(v.ratio.toFixed(2)), v.p90DurationMs])).toEqual([
      ["alice", 2, 0.67, 30],
      ["bob", 1, 0.33, 20],
    ]);
    expect(took?.distinct).toBe(3);
  });
});

describe("tokenValueFilter", () => {
  test("pins one placeholder and lets the others be anything", () => {
    const filter = tokenValueFilter("GET /a/<n> took <n>ms user=<*>", "messageTemplate", 3, "a.b");
    expect(filter).toEqual({ key: "$metadata.message", type: "string", operation: "regex", value: "^\\s*GET\\s+/a/.*?\\s+took\\s+.*?ms\\s+user=a\\.b" });
    const regex = new RegExp(filter.value);
    expect(regex.test("GET /a/12 took 40ms user=a.b")).toBe(true);
    expect(regex.test("GET /a/12 took 40ms user=axb")).toBe(false);
    expect(tokenValueFilter("disk <n>% full", "errorTemplate", 1, "90").key).toBe("$metadata.error");
  });
});
