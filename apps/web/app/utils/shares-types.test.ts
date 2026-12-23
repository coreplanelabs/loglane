import { expect, test } from "bun:test";
import { embedUrl, iframeSnippet, parseEmbedOptions, presetForRange, shareTokenFromPath, shareUrl } from "./shares-types";

test("embed options are read leniently: unknown values are ignored and the refresh is clamped", () => {
  expect(parseEmbedOptions({})).toEqual({ embed: false, theme: null, range: null, refresh: 0 });
  expect(parseEmbedOptions({ embed: "1", theme: "dark", range: "24h", refresh: "60" })).toEqual({ embed: true, theme: "dark", range: "24h", refresh: 60 });
  expect(parseEmbedOptions({ embed: "yes", theme: "blue", range: "2y", refresh: "5" })).toEqual({ embed: false, theme: null, range: null, refresh: 30 });
  expect(parseEmbedOptions({ refresh: "100000" }).refresh).toBe(900);
  expect(parseEmbedOptions({ refresh: "0" }).refresh).toBe(0);
  expect(parseEmbedOptions({ refresh: "nope" }).refresh).toBe(0);
});

test("a shared page opens on the preset closest to the dashboard's default", () => {
  expect(presetForRange(null)).toBe("1h");
  expect(presetForRange({ kind: "relative", ms: 86_400_000 })).toBe("24h");
  expect(presetForRange({ kind: "relative", ms: 90 * 86_400_000 })).toBe("30d");
  expect(presetForRange({ kind: "absolute", from: 0, to: 20 * 60_000 })).toBe("15m");
});

test("links and snippets", () => {
  expect(shareUrl("https://logs.example.com/", "/share/lls_abc")).toBe("https://logs.example.com/share/lls_abc");
  expect(shareTokenFromPath("/share/lls_abc")).toBe("lls_abc");
  const src = embedUrl("https://logs.example.com", "/share/lls_abc", { theme: "light", range: "7d", refresh: 60 });
  expect(src).toBe("https://logs.example.com/share/lls_abc?embed=1&theme=light&range=7d&refresh=60");
  const snippet = iframeSnippet(src, { width: "100%", height: 300, title: 'Requests "p95"' });
  expect(snippet).toContain('src="https://logs.example.com/share/lls_abc?embed=1&amp;theme=light&amp;range=7d&amp;refresh=60"');
  expect(snippet).toContain('title="Requests &quot;p95&quot;"');
  expect(snippet).toContain('height="300"');
});

test("expiry choices turn into a time, or null for never", async () => {
  const { expiresAtFor } = await import("./shares-types");
  expect(expiresAtFor("never", 1000)).toBeNull();
  expect(expiresAtFor("7d", 1000)).toBe(1000 + 7 * 86_400_000);
});
