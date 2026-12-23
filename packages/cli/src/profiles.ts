import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { CLIError, ExitCode } from "./errors";

// The API client's own settings: one profile per Loglane deployment. Separate from loglane.config.json, which
// describes a self-hosted deployment for `install` and `deploy`.
export interface Profile {
  url?: string;
  apiKey?: string;
  keyId?: string;
  name?: string;
  /** The workspace the key belongs to: an API key only reaches its own workspace. */
  workspaceId?: string;
  workspaceSlug?: string;
  workspaceName?: string;
}

export interface ConfigFile {
  currentProfile?: string;
  profiles: Record<string, Profile>;
}

export const DEFAULT_PROFILE = "default";

export type KeySource = "flag" | "env" | "profile";

export interface ResolvedProfile {
  profileName: string;
  profile: Profile;
  url?: string;
  apiKey?: string;
  keySource?: KeySource;
  /** A workspace id (ws_…) or slug: --workspace, LOGLANE_WORKSPACE, or the profile's own with the profile's key. */
  workspace?: string;
}

type Env = Record<string, string | undefined>;

export function configPath(env: Env, home: string): string {
  const base = env.XDG_CONFIG_HOME?.trim() ? (env.XDG_CONFIG_HOME as string) : join(home, ".config");
  return join(base, "loglane", "config.json");
}

export function readConfigFile(path: string): ConfigFile {
  if (!existsSync(path)) return { profiles: {} };
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    throw new CLIError(`Could not read ${path}: it is not valid JSON`, ExitCode.GENERAL, "Fix or delete the file, then run `loglane login`");
  }
  const record = (parsed ?? {}) as Partial<ConfigFile>;
  const profiles = record.profiles && typeof record.profiles === "object" ? record.profiles : {};
  return { ...(typeof record.currentProfile === "string" ? { currentProfile: record.currentProfile } : {}), profiles };
}

// The file holds API keys, so it is only readable by its owner.
export function writeConfigFile(path: string, file: ConfigFile): void {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  writeFileSync(path, `${JSON.stringify(file, null, 2)}\n`, { mode: 0o600 });
  chmodSync(path, 0o600);
}

/** An origin with no path or trailing slash. A bare host gets https://, or http:// when it is local. */
export function normalizeUrl(raw: string): string {
  let value = raw.trim();
  if (!value) throw new CLIError("The URL is empty", ExitCode.USAGE);
  if (!/^https?:\/\//i.test(value)) {
    const local = /^(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(:\d+)?(\/|$)/i.test(value);
    value = `${local ? "http" : "https"}://${value}`;
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new CLIError(`Invalid URL: "${raw}"`, ExitCode.USAGE, "Use the web app origin, e.g. https://loglane.example.com");
  }
  const path = url.pathname.replace(/\/+$/, "");
  return `${url.protocol}//${url.host}${path}`;
}

export function profileNameOf(file: ConfigFile, env: Env, flag?: string): string {
  return flag?.trim() || env.LOGLANE_PROFILE?.trim() || file.currentProfile || DEFAULT_PROFILE;
}

/**
 * Flags win over env vars, which win over the profile. A profile's key is only sent to the profile's own URL: when
 * --url or LOGLANE_URL points somewhere else, the stored key stays home. The profile's workspace goes with its key:
 * a key from --api-key or LOGLANE_API_KEY may belong to another workspace, so it is asked for its own.
 */
export function resolveProfile(file: ConfigFile, env: Env, flags: { url?: string; profile?: string; apiKey?: string; workspace?: string }): ResolvedProfile {
  const profileName = profileNameOf(file, env, flags.profile);
  const profile = file.profiles[profileName] ?? {};
  const rawUrl = flags.url ?? env.LOGLANE_URL ?? profile.url;
  const url = rawUrl ? normalizeUrl(rawUrl) : undefined;
  const chosen = flags.workspace?.trim() || env.LOGLANE_WORKSPACE?.trim() || undefined;
  const base = { profileName, profile, url, ...(chosen ? { workspace: chosen } : {}) };
  if (flags.apiKey) return { ...base, apiKey: flags.apiKey, keySource: "flag" };
  if (env.LOGLANE_API_KEY) return { ...base, apiKey: env.LOGLANE_API_KEY, keySource: "env" };
  const sameHome = profile.url && url && normalizeUrl(profile.url) === url;
  if (profile.apiKey && sameHome) return { ...base, apiKey: profile.apiKey, keySource: "profile", workspace: chosen ?? profile.workspaceId };
  return base;
}

export function saveProfile(file: ConfigFile, name: string, profile: Profile): ConfigFile {
  return { currentProfile: file.currentProfile ?? name, profiles: { ...file.profiles, [name]: profile } };
}

export function forgetKey(file: ConfigFile, name: string): { file: ConfigFile; forgotten?: Profile } {
  const current = file.profiles[name];
  if (!current?.apiKey) return { file };
  const kept: Profile = current.url ? { url: current.url } : {};
  return { file: { ...file, profiles: { ...file.profiles, [name]: kept } }, forgotten: current };
}

export function maskKey(key: string): string {
  return key.length <= 12 ? "llk_…" : `${key.slice(0, 8)}…${key.slice(-4)}`;
}
