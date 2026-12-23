import { randomString, SLUG_SHAPE, slugify } from "./slugify";

// How a new account's first workspace is named: a work address names it after the
// company ("Acme" for jane@acme.com), anyone else gets "Jane's Workspace".

// Mailbox providers: an address at one of these says nothing about where its owner works.
const PERSONAL_DOMAINS = new Set([
  "gmail.com",
  "googlemail.com",
  "outlook.com",
  "hotmail.com",
  "hotmail.co.uk",
  "live.com",
  "msn.com",
  "yahoo.com",
  "yahoo.co.uk",
  "ymail.com",
  "icloud.com",
  "me.com",
  "mac.com",
  "aol.com",
  "proton.me",
  "protonmail.com",
  "pm.me",
  "gmx.com",
  "gmx.de",
  "web.de",
  "mail.com",
  "zoho.com",
  "yandex.com",
  "yandex.ru",
  "fastmail.com",
  "hey.com",
  "tutanota.com",
  "qq.com",
  "163.com",
  "126.com",
  "naver.com",
  "orange.fr",
  "free.fr",
  "laposte.net",
  "btinternet.com",
  "comcast.net",
  "verizon.net",
  "att.net",
  "users.noreply.github.com",
]);

export function emailDomain(email: string): string {
  return (email.split("@")[1] ?? "").trim().toLowerCase();
}

export function isPersonalDomain(domain: string): boolean {
  return !domain || PERSONAL_DOMAINS.has(domain) || domain.endsWith(".noreply.github.com");
}

// The given name in an address's local part; empty for generated ids and aliases with digits in them.
export function forenameFromEmail(email: string): string {
  const local = (email.split("@")[0] ?? "").trim();
  if (!local || /\d/.test(local)) return "";
  const first = local.split(/[._+-]/)[0] ?? "";
  if (!/^\p{L}+$/u.test(first)) return "";
  return first.charAt(0).toUpperCase() + first.slice(1);
}

// The name an address suggests, for an account made without one: "Jane Doe" for jane.doe+news@acme.com. Null
// where forenameFromEmail finds nothing.
export function nameFromEmail(email: string): string | null {
  const local = (email.split("@")[0] ?? "").split("+")[0] ?? "";
  if (!forenameFromEmail(`${local}@`)) return null;
  return local
    .split(/[._-]+/)
    .filter((part) => /^\p{L}+$/u.test(part))
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ")
    .slice(0, 120);
}

export interface WorkspaceNameSource {
  email?: string | null;
  name?: string | null;
}

const GENERIC_WORKSPACE_NAME = "My Workspace";
export const MIN_WORKSPACE_NAME_LENGTH = 4;
export const MAX_WORKSPACE_NAME_LENGTH = 128;

// A derived name comes from an arbitrary email domain or an OAuth display name; anything slugify cannot
// handle collapses to a space so a hostile name cannot fail a signup.
function sanitize(name: string): string {
  const cleaned = name
    .replace(/[^\p{L}\p{N}\-_' ]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!/[\p{L}\p{N}]/u.test(cleaned)) return "";
  return cleaned.length > MAX_WORKSPACE_NAME_LENGTH ? cleaned.substring(0, MAX_WORKSPACE_NAME_LENGTH).trim() : cleaned;
}

function deriveRawName(source: WorkspaceNameSource): string {
  const domain = emailDomain(source.email ?? "");
  if (!isPersonalDomain(domain)) {
    const label = domain.split(".")[0] ?? "";
    if (label) return label.charAt(0).toUpperCase() + label.slice(1);
  }
  const forename = source.name?.trim().split(/\s+/)[0] || forenameFromEmail(source.email ?? "");
  if (forename) return `${forename}'s Workspace`;
  return GENERIC_WORKSPACE_NAME;
}

export function workspaceNameFromUser(source: WorkspaceNameSource): string {
  const sanitized = sanitize(deriveRawName(source));
  if (!sanitized) return GENERIC_WORKSPACE_NAME;
  if (sanitized.length < MIN_WORKSPACE_NAME_LENGTH) return `${sanitized} Workspace`;
  return sanitized;
}

export function workspaceSlugFromName(name: string): string {
  try {
    const slug = slugify(name, true)
      .replace(/-{2,}/g, "-")
      .replace(/^-+|-+$/g, "");
    if (slug.length >= 3 && SLUG_SHAPE.test(slug)) return slug;
  } catch {}
  return `workspace-${randomString(6)}`;
}

export function workspaceIdentityFromUser(source: WorkspaceNameSource): { name: string; slug: string } {
  const name = workspaceNameFromUser(source);
  return { name, slug: workspaceSlugFromName(name) };
}
