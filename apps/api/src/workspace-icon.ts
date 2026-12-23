import * as logger from "@loglane/core/logger";
import { getWorkspace, setWorkspaceIconUpdatedAt } from "@loglane/store/workspaces";
import type { Bindings } from "./bindings";

// A workspace's icon: the company's favicon, fetched when a workspace is made by someone with a work
// address, or an image someone uploads in settings. The bytes are in KV; the
// workspace row's iconUpdatedAt says there is one and versions its URL.

export const ICON_SIZE = 128;
export const MAX_ICON_BYTES = 1024 * 1024;
export const ICON_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif", "image/x-icon", "image/vnd.microsoft.icon"] as const;
const FETCH_TIMEOUT_MS = 2500;

type IconEnv = Pick<Bindings, "KV" | "DB">;

const iconKey = (workspaceId: string) => `workspace-icon:${workspaceId}`;

// faviconV2 answers 404 when the domain has no real favicon (s2 would serve a generic globe), so a miss
// leaves the workspace on its initial. fallback_opts=SIZE takes the closest size the site has: without it,
// most sites (no 128 px icon) answer 404 too.
export function faviconUrl(domain: string, size = ICON_SIZE): string {
  return `https://t3.gstatic.com/faviconV2?client=SOCIAL&type=FAVICON&fallback_opts=SIZE&url=https://${encodeURIComponent(domain)}&size=${size}`;
}

// Domains reserved for documentation and testing (RFC 2606) have no favicon worth asking for.
export function hasFaviconWorthFetching(domain: string): boolean {
  return !/(^|\.)(example\.(com|org|net)|example|test|invalid|localhost)$/.test(domain);
}

export async function readWorkspaceIcon(env: IconEnv, workspaceId: string): Promise<{ body: ArrayBuffer; contentType: string } | null> {
  const { value, metadata } = await env.KV.getWithMetadata<{ contentType?: string }>(iconKey(workspaceId), "arrayBuffer");
  if (!value) return null;
  return { body: value, contentType: metadata?.contentType ?? "image/png" };
}

export async function putWorkspaceIcon(env: IconEnv, workspaceId: string, body: ArrayBuffer, contentType: string): Promise<number> {
  await env.KV.put(iconKey(workspaceId), body, { metadata: { contentType } });
  const at = Date.now();
  await setWorkspaceIconUpdatedAt(env, workspaceId, at);
  return at;
}

export async function deleteWorkspaceIcon(env: IconEnv, workspaceId: string): Promise<void> {
  await env.KV.delete(iconKey(workspaceId));
  await setWorkspaceIconUpdatedAt(env, workspaceId, null);
}

// Sets the icon from the company domain's favicon, unless the workspace already has one (an upload
// that beat the fetch). Never throws: a workspace without an icon shows its initial.
// The icon that was set, or null when none was (no favicon worth having, or the workspace already has an icon).
export type FaviconIcon = { contentType: string; bytes: number };

export async function setWorkspaceIconFromDomain(env: IconEnv, workspaceId: string, domain: string, fetcher: typeof fetch = fetch): Promise<FaviconIcon | null> {
  if (!hasFaviconWorthFetching(domain)) return null;
  try {
    const response = await fetcher(faviconUrl(domain), { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
    if (!response.ok) return null;
    const contentType = (response.headers.get("content-type") ?? "image/png").split(";")[0]?.trim() || "image/png";
    if (!contentType.startsWith("image/")) return null;
    const body = await response.arrayBuffer();
    if (body.byteLength === 0 || body.byteLength > MAX_ICON_BYTES) return null;
    if ((await getWorkspace(env, workspaceId))?.iconUpdatedAt) return null;
    await putWorkspaceIcon(env, workspaceId, body, contentType);
    return { contentType, bytes: body.byteLength };
  } catch (error) {
    logger.warn("Could not fetch the workspace's icon from its domain", { workspaceId, domain }, error);
    return null;
  }
}
