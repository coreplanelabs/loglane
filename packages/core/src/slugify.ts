// A workspace slug is the first segment of every app URL (/<slug>/explore), so it
// can never be a word the app routes itself.
export const RESERVED_SLUGS = [
  "404",
  "account",
  "accounts",
  "admin",
  "alert",
  "alerts",
  "api",
  "api-key",
  "api-keys",
  "auth",
  "chart",
  "cli",
  "config",
  "console",
  "create",
  "dashboard",
  "dashboards",
  "datasets",
  "error",
  "errors",
  "event",
  "events",
  "explore",
  "forgot-password",
  "global",
  "heartbeat",
  "heartbeats",
  "home",
  "invite",
  "invites",
  "issues",
  "join",
  "login",
  "logout",
  "markers",
  "mcp",
  "mcp-server",
  "metrics",
  "new",
  "oauth",
  "onboarding",
  "public",
  "queries",
  "random",
  "request",
  "requests",
  "reset-password",
  "services",
  "settings",
  "share",
  "signup",
  "snapshot",
  "snapshots",
  "team",
  "undefined",
  "service-map",
  "traces",
  "usage",
  "users",
  "verify-email",
  "workspace",
  "workspaces",
];

const ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";

export function randomString(length: number): string {
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  let out = "";
  for (const byte of bytes) out += ALPHABET[byte % ALPHABET.length];
  return out;
}

export function slugify(s: string, allowShort = false, allowReserved = false): string {
  let res = s.normalize("NFD").replace(/[̀-ͯ]/g, "");
  res = res.replace(/[^a-z\d\-_\s]/gi, "");
  res = res
    .trim()
    .replace(/\s+/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^-+|-+$/g, "");
  // Nothing of the name can be in a slug (another script, only symbols).
  if (!res) return randomString(8);
  if (res.length < 3 && !allowShort) res += randomString(6);
  if (res.length > 64) res = res.substring(0, 64).replace(/-+$/, "");
  res = res.toLowerCase();
  if (!allowReserved && RESERVED_SLUGS.includes(res)) res += `-${randomString(6)}`;
  return res;
}

export const SLUG_SHAPE = /^[a-z0-9_]+(?:-[a-z0-9_]+)*$/;

export function isValidSlug(slug: string): boolean {
  return slug.length >= 3 && slug.length <= 64 && SLUG_SHAPE.test(slug) && !RESERVED_SLUGS.includes(slug);
}
