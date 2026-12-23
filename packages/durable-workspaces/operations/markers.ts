import { Exception, newId } from "@loglane/core";
import { and, desc, eq, gte, isNull, lt, lte, ne, or, type SQL, sql } from "drizzle-orm";
import { getDrizzleClient, type StoreEnv } from "../store";
import { MARKER_STATUSES, type Marker, type MarkerRow, type MarkerStatus } from "../models/markers";
import { markers } from "../schemas/markers";
import { notFound, versionConflict } from "./versioned";

export type { Marker } from "../models/markers";
export { MARKER_STATUSES, MARKER_TYPES, type MarkerStatus } from "../models/markers";

export const DEFAULT_MARKER_LIMIT = 200;
export const MAX_MARKER_LIMIT = 1000;
// Metadata is for a few CI details (commit, branch, run link), not a log; this keeps a row small.
const MAX_METADATA_BYTES = 16_384;

export interface MarkerInput {
  name: string;
  description?: string | null;
  type?: string | null;
  url?: string | null;
  service?: string | null;
  startTime?: number;
  endTime?: number | null;
  metadata?: Record<string, unknown> | null;
  environment?: string | null;
  release?: string | null;
  repository?: string | null;
  commit?: string | null;
  ref?: string | null;
  author?: string | null;
  source?: string | null;
  status?: MarkerStatus | null;
  tags?: string[] | null;
}

// The release fields are plain nullable columns, copied as they are on create and update.
const RELEASE_FIELDS = ["environment", "release", "repository", "commit", "ref", "author", "source", "status"] as const;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

// Rows written by hand (or before a value was validated) are read leniently: an unknown status reads as
// null and tags keep only their strings, so one odd row cannot break a list.
function toMarker({ deletedAt: _deletedAt, ...row }: MarkerRow): Marker {
  return {
    ...row,
    metadata: isRecord(row.metadata) ? row.metadata : null,
    status: (MARKER_STATUSES as readonly string[]).includes(row.status ?? "") ? (row.status as MarkerStatus) : null,
    tags: Array.isArray(row.tags) ? row.tags.filter((tag): tag is string => typeof tag === "string") : [],
  };
}

function checkRange(startTime: number, endTime: number | null): void {
  if (endTime !== null && endTime < startTime) throw new Exception("A marker cannot end before it starts.", 400, { startTime, endTime });
}

function checkMetadata(metadata: Record<string, unknown> | null): void {
  if (metadata && JSON.stringify(metadata).length > MAX_METADATA_BYTES) {
    throw new Exception(`Marker metadata is limited to ${MAX_METADATA_BYTES} bytes of JSON.`, 400);
  }
}

// Deletes are soft (the row stays with deleted_at set); every read goes through this condition.
const live = isNull(markers.deletedAt);

// Markers that touch the window [from, to], newest first: points inside it, and ranges that overlap it
// even if they started earlier.
export interface ListMarkersParams {
  from: number;
  to: number;
  service?: string;
  type?: string;
  environment?: string;
  status?: MarkerStatus;
  source?: string;
  limit?: number;
}

export async function listMarkers(env: StoreEnv, params: ListMarkersParams): Promise<Marker[]> {
  const limit = Math.min(Math.max(params.limit ?? DEFAULT_MARKER_LIMIT, 1), MAX_MARKER_LIMIT);
  const overlaps = and(lte(markers.startTime, params.to), or(gte(markers.startTime, params.from), gte(markers.endTime, params.from)));
  const filters = [live, overlaps];
  if (params.service) filters.push(eq(markers.service, params.service));
  if (params.type) filters.push(eq(markers.type, params.type));
  if (params.environment) filters.push(eq(markers.environment, params.environment));
  if (params.status) filters.push(eq(markers.status, params.status));
  if (params.source) filters.push(eq(markers.source, params.source));
  const rows = await getDrizzleClient(env)
    .select()
    .from(markers)
    .where(and(...filters))
    .orderBy(desc(markers.startTime), desc(markers.id))
    .limit(limit);
  return rows.map(toMarker);
}

export async function getMarker(env: StoreEnv, id: string): Promise<Marker | null> {
  const [row] = await getDrizzleClient(env)
    .select()
    .from(markers)
    .where(and(eq(markers.id, id), live))
    .limit(1);
  return row ? toMarker(row) : null;
}

// The marker before this one for the same service (none matches none) and, unless `anyEnvironment`, the
// same environment: what the Changes tab compares a deploy with. Markers that start at the same moment are
// ordered by id, so two markers never name each other as previous.
export async function previousMarker(
  env: StoreEnv,
  marker: Pick<Marker, "id" | "service" | "environment" | "startTime">,
  options: { anyEnvironment?: boolean } = {},
): Promise<Marker | null> {
  const same = (column: typeof markers.service | typeof markers.environment, value: string | null): SQL => (value === null ? isNull(column) : eq(column, value));
  const filters: SQL[] = [
    live,
    same(markers.service, marker.service),
    ne(markers.id, marker.id),
    or(lt(markers.startTime, marker.startTime), and(eq(markers.startTime, marker.startTime), lt(markers.id, marker.id))) as SQL,
  ];
  if (!options.anyEnvironment) filters.push(same(markers.environment, marker.environment));
  const [row] = await getDrizzleClient(env)
    .select()
    .from(markers)
    .where(and(...filters))
    .orderBy(desc(markers.startTime), desc(markers.id))
    .limit(1);
  return row ? toMarker(row) : null;
}

function releaseValues(params: Partial<MarkerInput>): Partial<typeof markers.$inferInsert> {
  const out: Partial<typeof markers.$inferInsert> = {};
  for (const key of RELEASE_FIELDS) if (params[key] !== undefined) out[key] = params[key];
  if (params.tags !== undefined) out.tags = params.tags ?? [];
  return out;
}

export async function createMarker(env: StoreEnv, params: MarkerInput & { createdBy: string }): Promise<Marker> {
  const now = Date.now();
  const startTime = params.startTime ?? now;
  const endTime = params.endTime ?? null;
  const metadata = params.metadata ?? null;
  checkRange(startTime, endTime);
  checkMetadata(metadata);
  const [row] = await getDrizzleClient(env)
    .insert(markers)
    .values({
      id: newId("marker"),
      name: params.name,
      description: params.description ?? null,
      type: params.type ?? null,
      url: params.url ?? null,
      service: params.service ?? null,
      startTime,
      endTime,
      metadata,
      environment: null,
      release: null,
      repository: null,
      commit: null,
      ref: null,
      author: null,
      source: null,
      status: null,
      tags: [],
      ...releaseValues(params),
      createdBy: params.createdBy,
      lastEditedBy: params.createdBy,
      createdAt: now,
      updatedAt: now,
      version: 1,
    })
    .returning();
  return toMarker(row as MarkerRow);
}

export async function updateMarker(env: StoreEnv, id: string, params: Partial<MarkerInput> & { version: number; editedBy?: string | null }): Promise<Marker> {
  const current = await getMarker(env, id);
  if (!current) throw notFound("marker", id);
  // The range is checked against what the row will hold, so moving only the start past the end is refused.
  checkRange(params.startTime ?? current.startTime, params.endTime !== undefined ? params.endTime : current.endTime);
  if (params.metadata !== undefined) checkMetadata(params.metadata);
  const set: Partial<typeof markers.$inferInsert> = { updatedAt: Date.now() };
  if (params.name !== undefined) set.name = params.name;
  if (params.description !== undefined) set.description = params.description;
  if (params.type !== undefined) set.type = params.type;
  if (params.url !== undefined) set.url = params.url;
  if (params.service !== undefined) set.service = params.service;
  if (params.startTime !== undefined) set.startTime = params.startTime;
  if (params.endTime !== undefined) set.endTime = params.endTime;
  if (params.metadata !== undefined) set.metadata = params.metadata;
  Object.assign(set, releaseValues(params));
  if (params.editedBy !== undefined) set.lastEditedBy = params.editedBy;
  const [row] = await getDrizzleClient(env)
    .update(markers)
    .set({ ...set, version: sql`${markers.version} + 1` })
    .where(and(eq(markers.id, id), eq(markers.version, params.version), live))
    .returning();
  if (row) return toMarker(row);
  const latest = await getMarker(env, id);
  if (!latest) throw notFound("marker", id);
  throw versionConflict("marker", id, latest.version);
}

// A soft delete: the row keeps its data with deleted_at set, and drops out of every list, chart and lookup.
// Deleting it again is a 404, as for a marker that never existed.
export async function deleteMarker(env: StoreEnv, id: string, deletedBy?: string | null): Promise<void> {
  const now = Date.now();
  const rows = await getDrizzleClient(env)
    .update(markers)
    .set({ deletedAt: now, updatedAt: now, ...(deletedBy === undefined ? {} : { lastEditedBy: deletedBy }) })
    .where(and(eq(markers.id, id), live))
    .returning({ id: markers.id });
  if (rows.length === 0) throw notFound("marker", id);
}
