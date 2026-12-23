import { expect, test } from "bun:test";
import { mkdtempSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { configPath, forgetKey, normalizeUrl, readConfigFile, resolveProfile, saveProfile, writeConfigFile } from "./profiles";

test("config lives under XDG_CONFIG_HOME, else ~/.config", () => {
  expect(configPath({ XDG_CONFIG_HOME: "/xdg" }, "/home/me")).toBe("/xdg/loglane/config.json");
  expect(configPath({}, "/home/me")).toBe("/home/me/.config/loglane/config.json");
});

test("URLs are normalised to an origin", () => {
  expect(normalizeUrl("loglane.example.com/")).toBe("https://loglane.example.com");
  expect(normalizeUrl("localhost:3000")).toBe("http://localhost:3000");
  expect(normalizeUrl("https://logs.example.com/")).toBe("https://logs.example.com");
  expect(() => normalizeUrl("")).toThrow();
});

const file = {
  currentProfile: "prod",
  profiles: { prod: { url: "https://prod.example.com", apiKey: "llk_prod", name: "laptop" }, dev: { url: "http://localhost:3000", apiKey: "llk_dev" } },
};

test("flags beat env vars, which beat the profile", () => {
  expect(resolveProfile(file, {}, {})).toMatchObject({ profileName: "prod", url: "https://prod.example.com", apiKey: "llk_prod", keySource: "profile" });
  expect(resolveProfile(file, { LOGLANE_PROFILE: "dev" }, {})).toMatchObject({ profileName: "dev", apiKey: "llk_dev" });
  expect(resolveProfile(file, { LOGLANE_PROFILE: "dev" }, { profile: "prod" }).profileName).toBe("prod");
  expect(resolveProfile(file, { LOGLANE_API_KEY: "llk_env" }, {})).toMatchObject({ apiKey: "llk_env", keySource: "env" });
  expect(resolveProfile(file, { LOGLANE_API_KEY: "llk_env" }, { apiKey: "llk_flag" })).toMatchObject({ apiKey: "llk_flag", keySource: "flag" });
});

test("a profile's key is never sent to another origin", () => {
  const elsewhere = resolveProfile(file, {}, { url: "https://evil.example.com" });
  expect(elsewhere.url).toBe("https://evil.example.com");
  expect(elsewhere.apiKey).toBeUndefined();
  expect(resolveProfile(file, { LOGLANE_URL: "prod.example.com" }, {}).apiKey).toBe("llk_prod");
});

test("the file is written owner-only, and logout keeps the URL but drops the key", () => {
  const path = join(mkdtempSync(join(tmpdir(), "loglane-")), "nested", "config.json");
  const saved = saveProfile({ profiles: {} }, "default", { url: "https://a.example.com", apiKey: "llk_a", keyId: "tok_1", name: "cli" });
  writeConfigFile(path, saved);
  expect(statSync(path).mode & 0o777).toBe(0o600);
  expect(readConfigFile(path)).toEqual({ currentProfile: "default", profiles: { default: { url: "https://a.example.com", apiKey: "llk_a", keyId: "tok_1", name: "cli" } } });
  const { file: after, forgotten } = forgetKey(saved, "default");
  expect(forgotten?.keyId).toBe("tok_1");
  expect(after.profiles.default).toEqual({ url: "https://a.example.com" });
  expect(forgetKey(after, "default").forgotten).toBeUndefined();
});

test("the profile's workspace goes with its key; --workspace and LOGLANE_WORKSPACE override it", () => {
  const withWorkspace = { ...file, profiles: { ...file.profiles, prod: { ...file.profiles.prod, workspaceId: "ws_prod" } } };
  expect(resolveProfile(withWorkspace, {}, {}).workspace).toBe("ws_prod");
  expect(resolveProfile(withWorkspace, { LOGLANE_WORKSPACE: "acme" }, {}).workspace).toBe("acme");
  expect(resolveProfile(withWorkspace, { LOGLANE_WORKSPACE: "acme" }, { workspace: "ws_flag" }).workspace).toBe("ws_flag");
  // Another key may belong to another workspace: it is asked for its own.
  expect(resolveProfile(withWorkspace, { LOGLANE_API_KEY: "llk_env" }, {}).workspace).toBeUndefined();
});
