import { expect, test } from "bun:test";
import * as hegel from "@hegeldev/hegel";
import * as gs from "@hegeldev/hegel/generators";
import { expiryRequest, MIN_RETENTION_DAYS, retentionDays, retentionFloorMs } from "./retention";

const DAY_MS = 86_400_000;
const settings = gs.oneOf(gs.text(), gs.integers().map(String), gs.floats().map(String));
const instants = gs.integers({ minValue: Date.UTC(2026, 0, 1), maxValue: Date.UTC(2100, 0, 1) });

test("retention is always a whole number of days, and never below the minimum", () =>
  hegel.test((tc) => {
    const days = retentionDays({ RETENTION_DAYS: tc.draw(settings) });
    expect(Number.isInteger(days)).toBe(true);
    expect(days).toBeGreaterThanOrEqual(MIN_RETENTION_DAYS);
  }));

test("whatever RETENTION_DAYS says, the cutoff is a date that keeps the minimum", () =>
  hegel.test((tc) => {
    const RETENTION_DAYS = tc.draw(settings, "RETENTION_DAYS");
    const now = tc.draw(instants, "now");
    const { before } = expiryRequest({ CLOUDFLARE_ACCOUNT_ID: "account", LAKE_BUCKET: "bucket" }, retentionDays({ RETENTION_DAYS }), new Date(now));
    expect(before).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(Date.parse(before)).toBeLessThanOrEqual(now - MIN_RETENTION_DAYS * DAY_MS);
    expect(retentionFloorMs({ RETENTION_DAYS, LAKE_OPS: {}, LAKE_CATALOG_TOKEN: "token" } as never, new Date(now))).toBe(Date.parse(before));
  }));
