import { fromZonedInput, toZonedInput } from "./timezone";
import { CircleCheckIcon, CircleXIcon, PinIcon, LoaderCircleIcon, RocketIcon, RotateCcwIcon, SlidersHorizontalIcon, TagIcon, TriangleAlertIcon } from "~/utils/icons";
import { STATUS_TONE, type StatusMeta } from "~/utils/status-text";
import { encodeExplorerQuery, type ExplorerQuery, sanitizeExplorerQuery } from "~/utils/telemetry/query";

// The shapes of the markers API (apps/api/src/routes/markers.ts), as the web app reads them, and the pure
// helpers the Markers page and the charts share.

export const MARKER_TYPES = ["deployment", "release", "incident", "config", "custom"] as const;
export const MARKER_STATUSES = ["in_progress", "succeeded", "failed", "rolled_back"] as const;
export type MarkerStatus = (typeof MARKER_STATUSES)[number];

export interface Marker {
  id: string;
  name: string;
  description: string | null;
  type: string | null;
  url: string | null;
  service: string | null;
  startTime: number;
  // Null for a point in time; set for a range.
  endTime: number | null;
  metadata: Record<string, unknown> | null;
  // The release details a CI step sends (all optional): where, what version, which commit, who, how it went.
  environment: string | null;
  // The version shipped; `version` below is the marker's own edit counter.
  release: string | null;
  // owner/repo (taken as GitHub) or a repository URL.
  repository: string | null;
  commit: string | null;
  ref: string | null;
  author: string | null;
  source: string | null;
  status: MarkerStatus | null;
  tags: string[];
  createdBy: string;
  lastEditedBy?: string | null;
  createdAt: number;
  updatedAt: number;
  version: number;
}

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

export type MarkerListParams = ({ last: number } | { from: number; to: number }) & {
  service?: string;
  type?: string;
  environment?: string;
  status?: MarkerStatus;
  source?: string;
  limit?: number;
};

export const MARKER_TYPE_LABELS: Record<string, string> = {
  deployment: "Deployment",
  release: "Release",
  incident: "Incident",
  config: "Config change",
  custom: "Custom",
};

export const markerTypeLabel = (type: string | null): string => (type ? (MARKER_TYPE_LABELS[type] ?? type) : "Marker");

// Badge colours by type, so a deploy and an incident read apart at a glance.
export function markerTypeColor(type: string | null): "success" | "error" | "warning" | "info" | "neutral" {
  switch (type) {
    case "deployment":
      return "info";
    case "release":
      return "success";
    case "incident":
      return "error";
    case "config":
      return "warning";
    default:
      return "neutral";
  }
}

export const MARKER_STATUS_LABELS: Record<MarkerStatus, string> = {
  in_progress: "In progress",
  succeeded: "Succeeded",
  failed: "Failed",
  rolled_back: "Rolled back",
};

export const markerStatusLabel = (status: string | null): string => (status ? (MARKER_STATUS_LABELS[status as MarkerStatus] ?? status) : "No status");

// A status as a word (StatusText): the console never puts a state in a tinted pill. A failed or rolled-back
// deploy stands out in the list and the panel.
export function markerStatusMeta(status: string | null): StatusMeta | null {
  switch (status) {
    case "succeeded":
      return { label: "Succeeded", hint: "The deploy finished.", icon: CircleCheckIcon, class: STATUS_TONE.success };
    case "failed":
      return { label: "Failed", hint: "The deploy failed.", icon: CircleXIcon, class: STATUS_TONE.error };
    case "rolled_back":
      return { label: "Rolled back", hint: "The change was rolled back.", icon: RotateCcwIcon, class: STATUS_TONE.warning };
    case "in_progress":
      return { label: "In progress", hint: "Still rolling out.", icon: LoaderCircleIcon, class: STATUS_TONE.info };
    default:
      return null;
  }
}

// The icon on a marker's chip and badge, so its kind reads without a legend.
export function markerIcon(type: string | null): string {
  switch (type) {
    case "deployment":
      return RocketIcon;
    case "release":
      return TagIcon;
    case "incident":
      return TriangleAlertIcon;
    case "config":
      return SlidersHorizontalIcon;
    default:
      return PinIcon;
  }
}

// The chart colour of a marker: the same tones as its badge, as CSS variables.
export function markerColor(type: string | null): string {
  const tone = markerTypeColor(type);
  return tone === "neutral" ? "var(--ui-text-muted)" : `var(--ui-${tone})`;
}

// A marker that touches the window: a point inside it, or a range that overlaps it.
export function markerInWindow(marker: Pick<Marker, "startTime" | "endTime">, from: number, to: number): boolean {
  return marker.startTime <= to && (marker.endTime ?? marker.startTime) >= from;
}

// The markers a service's charts show: its own, and those that name no service (they concern everything).
export const markersForService = (markers: Marker[], service: string): Marker[] => markers.filter((marker) => !marker.service || marker.service === service);

// The range to open Explorer on around a marker: a quarter of an hour
// either side of a point, or the range itself padded by a fifth of its length (at least five minutes).
export function windowAroundMarker(marker: Pick<Marker, "startTime" | "endTime">): { from: number; to: number } {
  const quarter = 15 * 60_000;
  if (marker.endTime === null) return { from: marker.startTime - quarter, to: marker.startTime + quarter };
  const pad = Math.max(5 * 60_000, Math.round((marker.endTime - marker.startTime) / 5));
  return { from: marker.startTime - pad, to: marker.endTime + pad };
}

// Events over time around a marker (its service's, when it names one), to see what the change did.
export function markerActivityQuery(marker: Pick<Marker, "startTime" | "endTime" | "service">): ExplorerQuery {
  return sanitizeExplorerQuery({
    view: "calculations",
    range: { kind: "absolute", ...windowAroundMarker(marker) },
    calculations: [{ operator: "count" }],
    filters: marker.service ? [{ key: "$metadata.service", type: "string", operation: "eq", value: marker.service }] : [],
  });
}

// Explorer on that query, where the chart draws the marker too.
export function exploreAroundMarker(marker: Pick<Marker, "startTime" | "endTime" | "service">): { path: string; query: { q: string } } {
  return { path: "/explore", query: { q: encodeExplorerQuery(markerActivityQuery(marker)) } };
}

// The cache key of a markers window: rounded outward to ten seconds, so the charts of one page, each
// resolving "the last hour" a moment apart, share one request.
export function markersWindowKey(from: number, to: number): { from: number; to: number; key: string } {
  const step = 10_000;
  const start = Math.floor(from / step) * step;
  const end = Math.ceil(to / step) * step;
  return { from: start, to: end, key: `${start}:${end}` };
}

// The pixel positions of the markers on a chart whose x axis spans [domainFrom, domainTo] over `width`
// pixels from `left`. The axis ends at the start of the last bucket, so `slack` (a bucket) lets a marker
// inside that last bucket show, at the edge. Markers outside are left out; a range is clipped.
export interface PlacedMarker {
  marker: Marker;
  x: number;
  width: number;
}
export function placeMarkers(markers: Marker[], domainFrom: number, domainTo: number, left: number, width: number, slack = 0): PlacedMarker[] {
  const span = domainTo - domainFrom;
  if (span <= 0 || width <= 0) return [];
  const toX = (time: number) => left + ((Math.min(Math.max(time, domainFrom), domainTo) - domainFrom) / span) * width;
  return markers
    .filter((marker) => markerInWindow(marker, domainFrom, domainTo + slack))
    .map((marker) => {
      if (marker.endTime === null) return { marker, x: toX(marker.startTime), width: 0 };
      const start = toX(marker.startTime);
      return { marker, x: start, width: Math.max(1, toX(marker.endTime) - start) };
    });
}

// The same for a bar chart over time buckets: bar i is centred at i of 0..count-1 across the plot (as
// unovis lays the bars out) and covers [times[i], times[i] + bucketMs). A bucket's edges are half a bar
// either side of its centre, so the time axis runs from half a bar before the plot to half a bar after.
export function placeMarkersOnBuckets(markers: Marker[], times: number[], bucketMs: number, left: number, width: number): PlacedMarker[] {
  const first = times[0];
  const last = times.at(-1);
  if (first === undefined || last === undefined || times.length < 2 || bucketMs <= 0 || width <= 0) return [];
  const half = width / (times.length - 1) / 2;
  return placeMarkers(markers, first, last + bucketMs, left - half, width + 2 * half);
}

// The calls a CI job makes after a deploy (the Markers page shows them). Requests go to the console's
// own origin: the web worker forwards /api/* to the api worker. The workspace is in the path.
export function markerCurlSnippet(origin: string, workspaceId = "<workspace-id>"): string {
  return [
    `curl -X POST ${origin}/api/v1/markers/${workspaceId} \\`,
    '  -H "Authorization: Bearer llk_…" \\',
    '  -H "Content-Type: application/json" \\',
    `  -d '{"name": "Deploy api v42", "type": "deployment", "service": "api", "environment": "production",`,
    `       "release": "v42", "repository": "acme/api", "commit": "4f2a9c1", "ref": "main", "author": "octocat",`,
    `       "source": "ci", "status": "succeeded", "tags": ["eu-west"], "url": "https://github.com/acme/api/releases/v42"}'`,
  ].join("\n");
}

export function markerGithubActionsSnippet(origin: string, workspaceId = "<workspace-id>"): string {
  return [
    "- name: Create a Loglane marker",
    "  run: |",
    `    curl -fsS -X POST ${origin}/api/v1/markers/${workspaceId} \\`,
    // biome-ignore lint/suspicious/noTemplateCurlyInString: a GitHub Actions expression, not a template
    '      -H "Authorization: Bearer ${{ secrets.LOGLANE_API_KEY }}" \\',
    '      -H "Content-Type: application/json" \\',
    "      -d @- <<JSON",
    "    {",
    // biome-ignore lint/suspicious/noTemplateCurlyInString: a shell expansion, not a template
    '      "name": "Deploy ${GITHUB_SHA::7}", "type": "deployment", "service": "api", "environment": "production",',
    '      "repository": "$GITHUB_REPOSITORY", "commit": "$GITHUB_SHA", "ref": "$GITHUB_REF_NAME",',
    '      "author": "$GITHUB_ACTOR", "source": "github-actions", "status": "succeeded",',
    '      "url": "$GITHUB_SERVER_URL/$GITHUB_REPOSITORY/actions/runs/$GITHUB_RUN_ID"',
    "    }",
    "    JSON",
  ].join("\n");
}

// Times are entered in the zone the console shows them in (utils/timezone.ts), through a datetime-local
// input; a value that names its own offset is read as written.
export function toUtcInput(ms: number): string {
  return toZonedInput(ms, true);
}
export function fromUtcInput(value: string): number | null {
  if (!value) return null;
  const ms = /[zZ]|[+-]\d\d:\d\d$/.test(value) ? Date.parse(value) : fromZonedInput(value);
  return Number.isFinite(ms) ? ms : null;
}

// The services and types the loaded markers mention, for the filters.
export function distinctValues(markers: Marker[], key: "service" | "type" | "environment" | "source" | "status"): string[] {
  return [...new Set(markers.map((marker) => marker[key]).filter((value): value is string => !!value))].sort();
}

// The CLI from a CI step: it fills the commit, ref, repository, author, run link and source from the CI's
// own environment (GitHub Actions, GitLab CI, CircleCI, Buildkite, Vercel).
export function markerCliSnippet(origin: string): string {
  return [
    `export LOGLANE_URL=${origin}`,
    "export LOGLANE_API_KEY=llk_…",
    'loglane markers create --name "Deploy api v42" --type deployment --service api \\',
    "  --environment production --release v42 --status succeeded --tag eu-west",
  ].join("\n");
}

// ---------- repository links ----------

type RepoHost = "github" | "gitlab" | "bitbucket";

// A browsable URL for a marker's repository: owner/repo is taken as GitHub, a git@host:path remote becomes
// https, and a trailing .git goes. Null when it is neither a URL nor owner/repo.
export function repositoryWebUrl(repository: string | null | undefined): string | null {
  const raw = repository?.trim();
  if (!raw) return null;
  const ssh = /^(?:ssh:\/\/)?git@([^:/]+)[:/](.+?)(?:\.git)?\/?$/.exec(raw);
  if (ssh) return `https://${ssh[1]}/${ssh[2]}`;
  if (/^https?:\/\/[^/\s]+\/\S+$/.test(raw)) return raw.replace(/\.git\/?$/, "").replace(/\/+$/, "");
  if (/^[\w.-]+\/[\w.-]+$/.test(raw)) return `https://github.com/${raw.replace(/\.git$/, "")}`;
  return null;
}

// Which forge a repository URL is on, for the shape of its commit and compare links. GitHub Enterprise and
// self-hosted GitLab are recognised by "github"/"gitlab" in the host name; other hosts get no links.
function repoHost(url: string): RepoHost | null {
  const host = new URL(url).hostname;
  if (host.includes("github")) return "github";
  if (host.includes("gitlab")) return "gitlab";
  if (host.includes("bitbucket")) return "bitbucket";
  return null;
}

function forge(repository: string | null | undefined): { base: string; host: RepoHost } | null {
  const base = repositoryWebUrl(repository);
  if (!base) return null;
  const host = repoHost(base);
  return host ? { base, host } : null;
}

export function commitUrl(repository: string | null | undefined, commit: string | null | undefined): string | null {
  const repo = forge(repository);
  if (!repo || !commit) return null;
  const sha = encodeURIComponent(commit);
  if (repo.host === "gitlab") return `${repo.base}/-/commit/${sha}`;
  if (repo.host === "bitbucket") return `${repo.base}/commits/${sha}`;
  return `${repo.base}/commit/${sha}`;
}

export function refUrl(repository: string | null | undefined, ref: string | null | undefined): string | null {
  const repo = forge(repository);
  if (!repo || !ref) return null;
  const path = ref.split("/").map(encodeURIComponent).join("/");
  if (repo.host === "gitlab") return `${repo.base}/-/tree/${path}`;
  if (repo.host === "bitbucket") return `${repo.base}/src/${path}`;
  return `${repo.base}/tree/${path}`;
}

// What changed between two deploys, as a link: GitHub's and GitLab's compare views take base...head.
export function compareUrl(repository: string | null | undefined, from: string | null | undefined, to: string | null | undefined): string | null {
  const repo = forge(repository);
  if (!repo || !from || !to || from === to) return null;
  const range = `${encodeURIComponent(from)}...${encodeURIComponent(to)}`;
  if (repo.host === "github") return `${repo.base}/compare/${range}`;
  if (repo.host === "gitlab") return `${repo.base}/-/compare/${range}`;
  return null;
}

// A full SHA shortened as git shows it; anything else (a short SHA, a tag) as it is.
export const shortSha = (commit: string): string => (/^[0-9a-f]{12,64}$/i.test(commit) ? commit.slice(0, 7) : commit);

// ---------- impact ----------

export const IMPACT_WINDOW_MS = 30 * 60_000;

// The windows a marker's impact compares: the half hour before it starts, and the half hour after it
// (after a range ends), cut at now. `after` is null while none of it has happened yet.
export function impactWindows(
  marker: Pick<Marker, "startTime" | "endTime">,
  now: number,
  windowMs = IMPACT_WINDOW_MS,
): { before: { from: number; to: number }; after: { from: number; to: number } | null } {
  const before = { from: marker.startTime - windowMs, to: marker.startTime };
  const anchor = marker.endTime ?? marker.startTime;
  const to = Math.min(now, anchor + windowMs);
  return { before, after: to > anchor ? { from: anchor, to } : null };
}

export type DeltaTone = "better" | "worse" | "same" | "neutral";
export interface MetricDelta {
  // The change as text: "+12%", "−3.1 pp", or "—" when either side is missing.
  label: string;
  tone: DeltaTone;
}

// How a metric moved from before to after. `relative` changes (throughput, latency) are shown in percent of
// the before value; `points` changes (error rate, a 0..1 fraction) in percentage points. Moves under the
// threshold read as "same". `worseWhen` says which direction is bad; "none" (throughput: more traffic is
// neither good nor bad) leaves it uncoloured.
export function metricDelta(
  before: number | null | undefined,
  after: number | null | undefined,
  options: { kind: "relative" | "points"; worseWhen: "up" | "down" | "none" },
): MetricDelta {
  if (before === null || before === undefined || after === null || after === undefined || !Number.isFinite(before) || !Number.isFinite(after)) {
    return { label: "—", tone: "neutral" };
  }
  const diff = after - before;
  let label: string;
  let small: boolean;
  if (options.kind === "points") {
    const pp = diff * 100;
    small = Math.abs(pp) < 0.1;
    label = `${pp >= 0 ? "+" : "−"}${Math.abs(pp).toFixed(Math.abs(pp) >= 10 ? 0 : 1)} pp`;
  } else if (before === 0) {
    small = after === 0;
    label = after === 0 ? "0%" : "new";
  } else {
    const pct = (diff / before) * 100;
    small = Math.abs(pct) < 5;
    label = `${pct >= 0 ? "+" : "−"}${Math.abs(pct) >= 10 ? Math.round(Math.abs(pct)) : Math.abs(pct).toFixed(1)}%`;
  }
  if (small) return { label, tone: options.worseWhen === "none" ? "neutral" : "same" };
  if (options.worseWhen === "none") return { label, tone: "neutral" };
  const up = diff > 0;
  return { label, tone: up === (options.worseWhen === "up") ? "worse" : "better" };
}

// ---------- related ----------

// How long after a marker the Related tab looks for new issues and incidents.
export const RELATED_WINDOW_MS = 6 * 3_600_000;

// Whether a moment falls in a marker's follow-up window: from its start to the window's length after it
// ends (or after its start, for a point).
export function inFollowUp(marker: Pick<Marker, "startTime" | "endTime">, at: number, windowMs = RELATED_WINDOW_MS): boolean {
  return at >= marker.startTime && at <= (marker.endTime ?? marker.startTime) + windowMs;
}

export interface ImpactStats {
  requests: number;
  perMinute: number;
  errorRate: number;
  // A service's p90; across services (a marker with no service), the slowest service's, since percentiles
  // of different services cannot be added up.
  p90: number | null;
}

// One window's numbers from the services API: the marker's service, or every service summed.
export function impactStats(services: Array<{ requests: number; errors: number; p90: number | null }>, windowMs: number): ImpactStats {
  const requests = services.reduce((sum, service) => sum + service.requests, 0);
  const errors = services.reduce((sum, service) => sum + service.errors, 0);
  const p90s = services.map((service) => service.p90).filter((value): value is number => value !== null && Number.isFinite(value));
  return {
    requests,
    perMinute: windowMs > 0 ? requests / (windowMs / 60_000) : 0,
    errorRate: requests > 0 ? errors / requests : 0,
    p90: p90s.length ? Math.max(...p90s) : null,
  };
}

// A length of time between markers, events or deploys, as people say it: 45s, 12m, 3h 20m, 2d 4h.
export function formatSpan(ms: number): string {
  if (!Number.isFinite(ms)) return "—";
  const abs = Math.abs(ms);
  const s = Math.round(abs / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.round(abs / 60_000);
  if (m < 60) return `${m}m`;
  const h = Math.floor(abs / 3_600_000);
  if (h < 24) {
    const rest = Math.round((abs - h * 3_600_000) / 60_000);
    return rest ? `${h}h ${rest}m` : `${h}h`;
  }
  const d = Math.floor(abs / 86_400_000);
  const rest = Math.round((abs - d * 86_400_000) / 3_600_000);
  return rest ? `${d}d ${rest}h` : `${d}d`;
}

// Where something sits relative to a marker: "+12m" after it, "−5m" before it.
export const offsetLabel = (ms: number): string => `${ms < 0 ? "−" : "+"}${formatSpan(ms)}`;

// The tabs of a marker's panel and page, in order; the page keeps the open one in `?tab=`.
export const MARKER_TABS = ["overview", "impact", "changes", "related", "metadata"] as const;
export type MarkerTab = (typeof MARKER_TABS)[number];
export const markerTabFrom = (value: unknown): MarkerTab => ((MARKER_TABS as readonly string[]).includes(String(value)) ? (value as MarkerTab) : "overview");
