import * as logger from "@loglane/core/logger";
import type { DatasetConfig } from "@loglane/telemetry/datasets";
import { type DurableWorkspaceEnv, getWorkspaceStub } from "../stub";
import { toDatasetConfig } from "./datasets";

// How the ingest worker reads a dataset's settings on every request without asking the workspace's
// Durable Object each time:
//
//   1. this isolate's memory, for MEMORY_TTL_MS
//   2. the Cloudflare edge cache of the data center, for EDGE_TTL_SECONDS (custom domains only: the
//      Cache API does nothing on workers.dev, which then falls through to KV)
//   3. KV, which the api worker rewrites on every change, read with a KV_CACHE_TTL_SECONDS edge cache
//   4. the workspace's Durable Object, the source of truth, which also creates a dataset the first time
//      an event names it
//
// Every key carries the workspace id: two workspaces may both have a dataset called `logs`. Each layer
// that missed is filled on the way back. A change therefore reaches every data center within
// about MEMORY + EDGE + KV cache time, a little over two minutes, without the api worker having to reach
// every isolate.

export interface DatasetCacheEnv extends DurableWorkspaceEnv {
  KV: KVNamespace;
}

export const MEMORY_TTL_MS = 30_000;
export const EDGE_TTL_SECONDS = 60;
export const KV_CACHE_TTL_SECONDS = 60;
const MEMORY_MAX = 1000;

export const datasetKvPrefix = (workspaceId: string) => `dataset:${workspaceId}:`;
export const datasetKvKey = (workspaceId: string, slug: string) => `${datasetKvPrefix(workspaceId)}${slug}`;
const edgeCacheUrl = (workspaceId: string, slug: string) => `https://datasets.loglane.internal/${encodeURIComponent(workspaceId)}/${encodeURIComponent(slug)}`;

/** What the ingest worker gets: the settings, or why the dataset cannot take events. */
export type DatasetLookupSource = "memory" | "edge" | "kv" | "workspace";
// `created`: this lookup made the dataset (the first event that named it).
export type DatasetLookup = { config: DatasetConfig; source: DatasetLookupSource; created?: boolean } | { config: null; reason: "limit"; source: DatasetLookupSource };
type Cached = { config: DatasetConfig } | { config: null; reason: "limit" };

const memory = new Map<string, { value: Cached; expires: number }>();

export function clearDatasetMemory() {
  memory.clear();
}

function remember(key: string, value: Cached, now: number) {
  if (memory.size >= MEMORY_MAX) memory.delete(memory.keys().next().value as string);
  memory.set(key, { value, expires: now + MEMORY_TTL_MS });
}

const edgeCache = (): Cache | null => (typeof caches !== "undefined" && "default" in caches ? (caches as unknown as { default: Cache }).default : null);

function isCached(value: unknown): value is Cached {
  if (!value || typeof value !== "object") return false;
  const cached = value as { config?: unknown; reason?: unknown };
  return (
    (cached.config === null && cached.reason === "limit") ||
    (typeof cached.config === "object" && cached.config !== null && typeof (cached.config as DatasetConfig).slug === "string")
  );
}

async function readEdge(workspaceId: string, slug: string): Promise<Cached | null> {
  const cache = edgeCache();
  if (!cache) return null;
  try {
    const response = await cache.match(edgeCacheUrl(workspaceId, slug));
    if (!response) return null;
    const value = await response.json();
    return isCached(value) ? value : null;
  } catch {
    return null;
  }
}

async function writeEdge(workspaceId: string, slug: string, value: Cached): Promise<void> {
  const cache = edgeCache();
  if (!cache) return;
  try {
    await cache.put(
      edgeCacheUrl(workspaceId, slug),
      new Response(JSON.stringify(value), { headers: { "content-type": "application/json", "cache-control": `max-age=${EDGE_TTL_SECONDS}` } }),
    );
  } catch (error) {
    logger.warn("Could not cache a dataset at the edge", { workspaceId, slug }, error);
  }
}

export async function loadDatasetConfig(
  env: DatasetCacheEnv,
  workspaceId: string,
  slug: string,
  ctx?: Pick<ExecutionContext, "waitUntil">,
  now = Date.now(),
): Promise<DatasetLookup> {
  const key = datasetKvKey(workspaceId, slug);
  const inMemory = memory.get(key);
  if (inMemory && inMemory.expires > now) return { ...inMemory.value, source: "memory" };

  const later = (task: Promise<unknown>) => (ctx ? ctx.waitUntil(task) : void task);

  const atEdge = await readEdge(workspaceId, slug);
  if (atEdge) {
    remember(key, atEdge, now);
    return { ...atEdge, source: "edge" };
  }

  try {
    const inKv = await env.KV.get(key, { type: "json", cacheTtl: KV_CACHE_TTL_SECONDS });
    if (isCached(inKv)) {
      remember(key, inKv, now);
      later(writeEdge(workspaceId, slug, inKv));
      return { ...inKv, source: "kv" };
    }
  } catch (error) {
    // KV being unavailable must not stop ingest: the workspace's object still answers.
    logger.warn("Could not read a dataset from KV", { workspaceId, slug }, error);
  }

  const ensured = await getWorkspaceStub(env, workspaceId).datasets.ensureDataset(slug);
  const value: Cached = ensured.dataset ? { config: toDatasetConfig(ensured.dataset) } : { config: null, reason: "limit" };
  remember(key, value, now);
  later(writeEdge(workspaceId, slug, value));
  // A refusal is not written to KV, so it ends as soon as a dataset is freed up or made in the UI.
  if (value.config) later(env.KV.put(key, JSON.stringify(value)).catch((error) => logger.warn("Could not write a dataset to KV", { workspaceId, slug }, error)));
  return value.config ? { ...value, source: "workspace", created: ensured.dataset !== null && ensured.created } : { ...value, source: "workspace" };
}

/** Called by the api worker after a change: KV holds the new settings, picked up as the caches expire. */
export async function publishDatasetConfig(env: { KV: KVNamespace }, workspaceId: string, config: DatasetConfig): Promise<void> {
  await env.KV.put(datasetKvKey(workspaceId, config.slug), JSON.stringify({ config } satisfies Cached));
  // The api worker's own data center can drop its copy now; other data centers wait for the TTL.
  await edgeCache()
    ?.delete(edgeCacheUrl(workspaceId, config.slug))
    .catch(() => undefined);
}

export async function unpublishDatasetConfig(env: { KV: KVNamespace }, workspaceId: string, slug: string): Promise<void> {
  await env.KV.delete(datasetKvKey(workspaceId, slug));
  await edgeCache()
    ?.delete(edgeCacheUrl(workspaceId, slug))
    .catch(() => undefined);
}
