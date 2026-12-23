import { Exception, newId } from "@loglane/core";
import { canPinToDashboard, type ExplorerQuery, sanitizeExplorerQuery, type TimeRange } from "@loglane/telemetry/explorer";
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { getDrizzleClient, type StoreEnv } from "../store";
import type { Dashboard, DashboardRow, Widget } from "../models";
import { WIDGET_TYPES, WIDGET_WIDTHS, type WidgetType, type WidgetWidth, dashboards } from "../schemas/dashboards";
import { dashboardShares } from "../schemas/shares";
import { notFound, versionConflict, withoutSoftDelete } from "./versioned";

export type { Dashboard, Widget } from "../models";
export type { WidgetType, WidgetWidth } from "../schemas/dashboards";

export const MAX_WIDGETS = 50;

export type WidgetInput = Omit<Widget, "id" | "query"> & { id?: string; query: unknown };

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const readRange = (value: unknown): TimeRange | null => (isRecord(value) ? sanitizeExplorerQuery({ range: value }).range : null);

// What was stored, read defensively: a widget that is no longer readable is left out rather than
// failing the dashboard, and each query goes through the explorer's sanitiser.
function toDashboard(row: DashboardRow): Dashboard {
  const widgets = (Array.isArray(row.widgets) ? row.widgets : []).flatMap((value): Widget[] => {
    if (!isRecord(value) || typeof value.id !== "string" || !isRecord(value.query)) return [];
    if (!WIDGET_TYPES.includes(value.type as WidgetType) || !WIDGET_WIDTHS.includes(value.width as WidgetWidth)) return [];
    const title = typeof value.title === "string" && value.title ? value.title : "Untitled";
    const query = sanitizeExplorerQuery(value.query);
    return [{ id: value.id, title, type: widgetTypeFor(query, value.type as WidgetType), width: value.width as WidgetWidth, query }];
  });
  return { ...withoutSoftDelete(row), widgets, defaultRange: readRange(row.defaultRange) };
}

// The type follows the query: a calculation query draws as one of the charts (a stray `list` becomes a line
// chart), any other view as a list.
export function widgetTypeFor(query: ExplorerQuery, type: WidgetType): WidgetType {
  if (query.view !== "calculations") return "list";
  return type === "list" ? "timeseries" : type;
}

// A calculation query must have every calculation complete; the other views show as lists.
// A widget without an id is new; a repeated id is replaced so ids stay unique.
function checkWidgets(widgets: WidgetInput[]): Widget[] {
  if (widgets.length > MAX_WIDGETS) throw new Exception(`A dashboard holds at most ${MAX_WIDGETS} widgets.`, 400);
  const seen = new Set<string>();
  return widgets.map((widget, index) => {
    if (!WIDGET_TYPES.includes(widget.type)) throw new Exception(`Unknown widget type ${widget.type}.`, 400);
    if (!WIDGET_WIDTHS.includes(widget.width)) throw new Exception(`Widget width must be one of ${WIDGET_WIDTHS.join(", ")}.`, 400);
    const query = sanitizeExplorerQuery(widget.query);
    if (!canPinToDashboard(query)) {
      throw new Exception(`Widget ${index + 1} (“${widget.title}”) needs every calculation complete.`, 400);
    }
    const id = widget.id && !seen.has(widget.id) ? widget.id : newId("widget");
    seen.add(id);
    return { id, title: widget.title, type: widgetTypeFor(query, widget.type), width: widget.width, query };
  });
}

const live = isNull(dashboards.deletedAt);

export async function listDashboards(env: StoreEnv): Promise<Dashboard[]> {
  const rows = await getDrizzleClient(env).select().from(dashboards).where(live).orderBy(desc(dashboards.updatedAt));
  return rows.map(toDashboard);
}

export async function getDashboard(env: StoreEnv, id: string): Promise<Dashboard | null> {
  const [row] = await getDrizzleClient(env)
    .select()
    .from(dashboards)
    .where(and(eq(dashboards.id, id), live))
    .limit(1);
  return row ? toDashboard(row) : null;
}

export async function createDashboard(
  env: StoreEnv,
  params: { name: string; description?: string | null; widgets?: WidgetInput[]; defaultRange?: TimeRange | null; createdBy?: string | null },
): Promise<Dashboard> {
  const widgets = checkWidgets(params.widgets ?? []);
  const now = Date.now();
  const [row] = await getDrizzleClient(env)
    .insert(dashboards)
    .values({
      id: newId("dashboard"),
      name: params.name,
      description: params.description ?? null,
      widgets,
      defaultRange: params.defaultRange ? readRange(params.defaultRange) : null,
      createdBy: params.createdBy ?? null,
      lastEditedBy: params.createdBy ?? null,
      createdAt: now,
      updatedAt: now,
      version: 1,
    })
    .returning();
  return toDashboard(row as DashboardRow);
}

export async function updateDashboard(
  env: StoreEnv,
  id: string,
  params: { version: number; name?: string; description?: string | null; widgets?: WidgetInput[]; defaultRange?: TimeRange | null; editedBy?: string | null },
): Promise<Dashboard> {
  const set: Partial<typeof dashboards.$inferInsert> = { updatedAt: Date.now() };
  if (params.name !== undefined) set.name = params.name;
  if (params.description !== undefined) set.description = params.description;
  if (params.defaultRange !== undefined) set.defaultRange = params.defaultRange ? readRange(params.defaultRange) : null;
  if (params.widgets !== undefined) set.widgets = checkWidgets(params.widgets);
  if (params.editedBy !== undefined) set.lastEditedBy = params.editedBy;
  const [row] = await getDrizzleClient(env)
    .update(dashboards)
    .set({ ...set, version: sql`${dashboards.version} + 1` })
    .where(and(eq(dashboards.id, id), eq(dashboards.version, params.version), live))
    .returning();
  if (row) return toDashboard(row);
  const current = await getDashboard(env, id);
  if (!current) throw notFound("dashboard", id);
  throw versionConflict("dashboard", id, current.version);
}

// Soft: the row stays with deleted_at set. Its public links are revoked too, so they stop working (and
// stay revoked: links are never brought back).
export async function deleteDashboard(env: StoreEnv, id: string, deletedBy?: string | null): Promise<void> {
  const db = getDrizzleClient(env);
  const now = Date.now();
  const rows = await db
    .update(dashboards)
    .set({ deletedAt: now, deletedBy: deletedBy ?? null, ...(deletedBy !== undefined && { lastEditedBy: deletedBy }) })
    .where(and(eq(dashboards.id, id), live))
    .returning({ id: dashboards.id });
  if (rows.length === 0) throw notFound("dashboard", id);
  await db
    .update(dashboardShares)
    .set({ revokedAt: now })
    .where(and(eq(dashboardShares.dashboardId, id), isNull(dashboardShares.revokedAt)));
}
