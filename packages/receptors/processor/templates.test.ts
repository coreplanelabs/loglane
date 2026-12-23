import { describe, expect, test } from "bun:test";
import type { Entry } from "@loglane/telemetry/models";
import { annotateTemplates, classifyToken, messageTemplate } from "./templates";

describe("messageTemplate", () => {
  test.each([
    ["Timeout after 3012 ms calling payments-api for order 8812", "Timeout after <n> ms calling payments-api for order <n>"],
    ["Request took 3012ms (45%)", "Request took <n>ms (<n>%)"],
    ["user 7f1c2c9e-3b1a-4c7e-9a52-1f0b8a6c9d21 signed in", "user <uuid> signed in"],
    ["mail sent to jane.doe@example.com", "mail sent to <email>"],
    ["GET https://api.example.com/v1/orders?id=4 failed", "GET <url> failed"],
    ["connect to 10.0.3.12:5432 refused", "connect to <ip> refused"],
    ['key "orders:991" not found', 'key "<str>" not found'],
    ['missing field "user name", skipping', 'missing field "<str>", skipping'],
    ["it doesn't work", "it doesn't work"],
    ["status=503 duration=12.5ms user=alice", "status=<n> duration=<n>ms user=alice"],
    ["pointer 0x7ffd5e8c failed", "pointer <hex> failed"],
    ["trace 4bf92f3577b34da6a3ce929d0e0e4736 dropped", "trace <id> dropped"],
    ["GET /orders/881/items/9f86d081884c7d65", "GET /orders/<n>/items/<id>"],
    ["retry (attempt 3), giving up.", "retry (attempt <n>), giving up."],
    ["upload to s3 using utf8 v2", "upload to s3 using utf8 v2"],
    ["  spaced\tout   words  ", "spaced out words"],
    ["Job send-receipt-10400 finished", "Job send-receipt-<n> finished"],
    ["charge for cus_k2j3h4x9 failed", "charge for cus_<id> failed"],
    ["request 4bf9-22ac-91d3 dropped", "request <id> dropped"],
    ["calling payments-api now", "calling payments-api now"],
    ["first line 12\nsecond line 13", "first line <n>"],
  ])("%s", (message, expected) => {
    expect(messageTemplate(message)).toBe(expected);
  });

  test("gives the same template for messages that differ only in values", () => {
    expect(messageTemplate("Cache miss for key user:123 after 4ms")).toBe(messageTemplate("Cache miss for key user:98765 after 120ms"));
  });

  test("caps its input and output", () => {
    const long = "word ".repeat(2000);
    expect(messageTemplate(long).length).toBeLessThanOrEqual(512);
  });

  test("an unclosed quote is a plain character", () => {
    expect(messageTemplate('say "hello 12')).toBe('say "hello <n>');
  });

  test("keeps brackets around a classified token", () => {
    expect(classifyToken("[id=42],")).toBe("[id=<n>],");
    expect(classifyToken("...")).toBe("...");
  });
});

describe("annotateTemplates", () => {
  test("fills the message and error templates", () => {
    const entry = { _message: "Paid order 42", _error: "Card 4242 declined" } as Entry;
    annotateTemplates(entry);
    expect(entry._messageTemplate).toBe("Paid order <n>");
    expect(entry._errorTemplate).toBe("Card <n> declined");
  });

  test("templates a span's message (service, name and status), so spans have patterns too", () => {
    const ok = { _type: "span", _spanName: "GET /api/orders/8123", _message: "orders GET /api/orders/8123 200" } as Entry;
    const failed = { _type: "span", _spanName: "GET /api/orders/8124", _message: "orders GET /api/orders/8124 500 Error", _error: "Span status error" } as Entry;
    annotateTemplates(ok);
    annotateTemplates(failed);
    expect(ok._messageTemplate).toBe("orders GET /api/orders/<n> <n>");
    expect(failed._messageTemplate).toBe("orders GET /api/orders/<n> <n> Error");
    expect(failed._errorTemplate).toBe("Span status error");
  });

  test("prefers the template the logger sent", () => {
    const entry = { _message: "Paid order 42", "{OriginalFormat}": "Paid order {OrderId}" } as unknown as Entry;
    annotateTemplates(entry);
    expect(entry._messageTemplate).toBe("Paid order {OrderId}");
  });

  test("keeps a template that is already set and skips events without text", () => {
    const entry = { _message: "a 1", _messageTemplate: "given" } as Entry;
    annotateTemplates(entry);
    expect(entry._messageTemplate).toBe("given");
    const bare = {} as Entry;
    annotateTemplates(bare);
    expect(bare._messageTemplate).toBeUndefined();
    expect(bare._errorTemplate).toBeUndefined();
  });
});
