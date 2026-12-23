import { defaultExplorerQuery, type ExplorerQuery, type RequestFilter } from "./query";
import { type DemoLog, type DemoRequest, type DemoSpan, demoRequests } from "./demo-requests";
import type { TelemetryQueryResult } from "./results";

export type SendDataLanguage = "agent" | "bash" | "opentelemetry" | "sentry";
export type OtelSetup = "sdk" | "collector";

// Where the ingest workers listen, as GET /api/v1/settings returns them. `otlpGrpc` is null in local development.
export interface IngestEndpoints {
  events: string;
  otlp: string;
  otlpGrpc: string | null;
}

export interface SendDataTarget {
  endpoints: IngestEndpoints;
  token: string;
  dataset: string;
  service: string;
  /** The deployment's MCP server and an API key for it, which the agent prompt connects the agent to. */
  mcp?: { url: string; key: string };
}

export interface SendDataSnippet {
  language: SendDataLanguage;
  label: string;
  highlight: string;
  instruction: string;
  code: string;
}

export const TOKEN_PLACEHOLDER = "<your-ingest-token>";
export const API_KEY_PLACEHOLDER = "<your-api-key>";
// Where the skills live: the agent installs them from the repository.
export const SKILLS_REPOSITORY = "coreplanelabs/loglane";
export const TOKEN_HEADER = "x-loglane-token";
export const DATASET_HEADER = "x-loglane-dataset";
export const SERVICE_HEADER = "x-loglane-service";

export const SEND_DATA_LANGUAGES: readonly SendDataLanguage[] = ["agent", "bash", "opentelemetry", "sentry"];
// The service the test command sends as, so the arrivals tell the test events from an instrumented service.
export const CURL_TEST_SERVICE = "curl-test";
export const OTEL_SETUPS: readonly { value: OtelSetup; label: string }[] = [
  { value: "sdk", label: "SDK" },
  { value: "collector", label: "Collector" },
];

const LABELS: Record<SendDataLanguage, string> = {
  agent: "Agent prompt",
  bash: "Bash",
  opentelemetry: "OpenTelemetry",
  sentry: "Sentry SDK",
};

const trimSlash = (url: string) => url.replace(/\/+$/, "");

export function eventsUrl(target: Pick<SendDataTarget, "endpoints" | "dataset">): string {
  return `${trimSlash(target.endpoints.events)}/v1/${target.dataset}`;
}

// The Sentry SDKs take the token as the DSN's key. They want a project number at the end, which Loglane does not use.
export function sentryDsn(target: Pick<SendDataTarget, "endpoints" | "token" | "dataset" | "service">): string {
  return `${trimSlash(target.endpoints.events).replace("://", `://${target.token}@`)}/${target.dataset}/${encodeURIComponent(target.service)}/1`;
}

export function otlpEndpoint(endpoints: Pick<IngestEndpoints, "otlp">): string {
  return trimSlash(endpoints.otlp);
}

export function otlpHeaders(target: Pick<SendDataTarget, "token" | "dataset">): string {
  return `${TOKEN_HEADER}=${target.token},${DATASET_HEADER}=${target.dataset}`;
}

// The prompt that sets a coding agent up end to end: the Loglane skills, the MCP server with its key, then
// the instrumentation (which the loglane-instrument skill covers in depth), checked through the MCP server.
function agent(target: SendDataTarget): string {
  const grpc = target.endpoints.otlpGrpc ? `\n- OTLP gRPC endpoint: ${target.endpoints.otlpGrpc} (same headers, as gRPC metadata)` : "";
  const mcpUrl = target.mcp?.url ?? "https://<your-domain>/mcp";
  const key = target.mcp?.key ?? API_KEY_PLACEHOLDER;
  return `Send telemetry from this project to Loglane, and connect yourself to Loglane so you can query it.

1. Install the Loglane agent skills (loglane, loglane-instrument, loglane-cli) from the ${SKILLS_REPOSITORY} GitHub repository:
   - Claude Code: claude plugin marketplace add ${SKILLS_REPOSITORY} && claude plugin install loglane@loglane
   - Any other agent: npx skills add ${SKILLS_REPOSITORY}
   If you cannot install them, read skills/loglane-instrument/SKILL.md and skills/loglane/SKILL.md in that repository instead.

2. Add Loglane's MCP server, named "loglane", in your user-level configuration (not a file in this repository):
   - URL: ${mcpUrl} (Streamable HTTP)
   - Header: Authorization: Bearer ${key}
   In Claude Code: claude mcp add --scope user --transport http loglane ${mcpUrl} --header "Authorization: Bearer ${key}"
   Check that it offers searchTools, runTool and runCode. If it only connects after a restart, tell me and carry on.

3. Instrument this project, following the loglane-instrument skill, with:
- OTLP endpoint: ${otlpEndpoint(target.endpoints)} (the SDK appends /v1/traces, /v1/logs and /v1/metrics)${grpc}
- JSON endpoint: ${eventsUrl(target)} (POST a JSON object or an array of objects)
- Ingest token header: ${TOKEN_HEADER}: ${target.token}
- Dataset header for OTLP: ${DATASET_HEADER}: ${target.dataset}
- Service header for JSON: ${SERVICE_HEADER}: <service name>
   Find the services and the language of each, add the official OpenTelemetry SDK and auto-instrumentation, and configure the exporter with:
   OTEL_EXPORTER_OTLP_ENDPOINT=${otlpEndpoint(target.endpoints)}
   OTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf
   OTEL_EXPORTER_OTLP_HEADERS=${otlpHeaders(target)}
   OTEL_SERVICE_NAME=<the service name>
   Capture incoming HTTP requests, outgoing HTTP and database calls, unhandled errors, and logs that carry the trace id. If a runtime has no OpenTelemetry SDK that works there, send structured JSON logs to the JSON endpoint instead.
   Put the ingest token in the environment file or secret store the project already uses. Do not commit the token or the API key.

4. Verify: start the service, send it one request, and check that the exporter gets a 2xx response from Loglane. Then use the MCP server (tools.telemetryQuery) to find the service's events from the last few minutes. If you add a test route, remove it after.

5. Show me the diff and tell me how to see the events. Do not commit. Ask me before you change a dependency that is not for telemetry.`;
}

function attribute(key: string, value: string | number): string {
  return typeof value === "number" ? `{"key":"${key}","value":{"intValue":${value}}}` : `{"key":"${key}","value":{"stringValue":"${value}"}}`;
}

function attributes(values: Record<string, string | number>): string {
  return `[${Object.entries(values)
    .map(([key, value]) => attribute(key, value))
    .join(",")}]`;
}

function nanos(ms: number): string {
  return `"$((NOW ${ms < 0 ? "-" : "+"} ${Math.abs(ms)}))000000"`;
}

function span(request: DemoRequest, demo: DemoSpan): string {
  const fields = [
    `"traceId":"$T${request.index}"`,
    `"spanId":"${demo.spanId}"`,
    ...(demo.parentSpanId ? [`"parentSpanId":"${demo.parentSpanId}"`] : []),
    `"name":"${demo.name}"`,
    `"kind":${demo.kind}`,
    `"startTimeUnixNano":${nanos(demo.startMs)}`,
    `"endTimeUnixNano":${nanos(demo.endMs)}`,
    // Only the root span carries the request id, which keeps the command short; the logs carry it too.
    `"attributes":${attributes(demo.parentSpanId ? demo.attributes : { requestId: `$R${request.index}`, ...demo.attributes })}`,
    ...(demo.error ? [`"status":{"code":2,"message":"${demo.error}"}`] : []),
  ];
  return `{${fields.join(",")}}`;
}

const SEVERITY: Record<DemoLog["level"], number> = { info: 9, warn: 13, error: 17 };

function logRecord(request: DemoRequest, log: DemoLog): string {
  const fields = [
    `"timeUnixNano":${nanos(log.atMs)}`,
    `"severityNumber":${SEVERITY[log.level]}`,
    `"severityText":"${log.level.toUpperCase()}"`,
    `"body":{"stringValue":"${log.message}"}`,
    `"traceId":"$T${request.index}"`,
    `"spanId":"${log.spanId}"`,
    `"attributes":${attributes({ requestId: `$R${request.index}`, ...log.attributes })}`,
  ];
  return `{${fields.join(",")}}`;
}

function otlpPost(target: SendDataTarget, signal: "traces" | "logs", body: string): string {
  return `curl -X POST "${otlpEndpoint(target.endpoints)}/v1/${signal}" \\
  -H "Content-Type: application/json" \\
  -H "${TOKEN_HEADER}: ${target.token}" \\
  -H "${DATASET_HEADER}: ${target.dataset}" \\
  --data-binary @- <<EOF
${body}
EOF`;
}

// Five requests from one shop, each with its own trace id and request id, and logs that carry both.
function bash(target: SendDataTarget): string {
  const requests = demoRequests();
  const resource = `"resource":{"attributes":${attributes({ "service.name": target.service })}}`;
  const spans = requests.flatMap((request) => request.spans.map((demo) => span(request, demo)));
  const logs = requests.flatMap((request) => request.logs.map((log) => logRecord(request, log)));
  const ids = requests.map(({ index }) => `T${index}=$(openssl rand -hex 16); R${index}=req_$(openssl rand -hex 8)`);
  return `NOW=$(($(date +%s) * 1000))
${ids.join("\n")}
${otlpPost(target, "traces", `{"resourceSpans":[{${resource},"scopeSpans":[{"spans":[\n${spans.join(",\n")}\n]}]}]}`)}
${otlpPost(target, "logs", `{"resourceLogs":[{${resource},"scopeLogs":[{"logRecords":[\n${logs.join(",\n")}\n]}]}]}`)}`;
}

function opentelemetry(target: SendDataTarget): string {
  return `export OTEL_EXPORTER_OTLP_ENDPOINT="${otlpEndpoint(target.endpoints)}"
export OTEL_EXPORTER_OTLP_PROTOCOL="http/protobuf"
export OTEL_EXPORTER_OTLP_HEADERS="${otlpHeaders(target)}"
export OTEL_SERVICE_NAME="${target.service}"`;
}

function collector(target: SendDataTarget): string {
  return `receivers:
  otlp:
    protocols:
      grpc:
        endpoint: 0.0.0.0:4317
      http:
        endpoint: 0.0.0.0:4318

processors:
  batch:

exporters:
  otlphttp/loglane:
    endpoint: ${otlpEndpoint(target.endpoints)}
    headers:
      ${TOKEN_HEADER}: ${target.token}
      ${DATASET_HEADER}: ${target.dataset}

service:
  pipelines:
    traces:
      receivers: [otlp]
      processors: [batch]
      exporters: [otlphttp/loglane]
    logs:
      receivers: [otlp]
      processors: [batch]
      exporters: [otlphttp/loglane]
    metrics:
      receivers: [otlp]
      processors: [batch]
      exporters: [otlphttp/loglane]`;
}

function sentry(target: SendDataTarget): string {
  return `Sentry.init({
  dsn: "${sentryDsn(target)}",
  environment: "production",
  tracesSampleRate: 1,
});`;
}

const COLLECTOR = {
  highlight: "yaml",
  instruction: "Add this exporter to your OpenTelemetry Collector configuration and restart the Collector",
  build: collector,
};

const BUILDERS: Record<SendDataLanguage, { highlight: string; instruction: string; build: (target: SendDataTarget) => string }> = {
  agent: { highlight: "markdown", instruction: "Paste this prompt into Claude Code, Cursor, Codex or another coding agent", build: agent },
  bash: {
    highlight: "bash",
    instruction: "Run this command in a terminal. It sends five demo requests from a shop, with traces and logs that call Cloudflare, AWS, Google Cloud, Azure, OpenAI and Stripe",
    build: bash,
  },
  opentelemetry: {
    highlight: "bash",
    instruction: "Set these variables where your service runs. Every OpenTelemetry SDK reads them to export traces, logs and metrics",
    build: opentelemetry,
  },
  sentry: {
    highlight: "javascript",
    instruction: "Already on a Sentry SDK? Change its DSN to this one, in any language, and its errors, logs and traces come here",
    build: sentry,
  },
};

export function sendDataSnippet(language: SendDataLanguage, target: SendDataTarget, otelSetup: OtelSetup = "sdk"): SendDataSnippet {
  const builder = language === "opentelemetry" && otelSetup === "collector" ? COLLECTOR : BUILDERS[language];
  return { language, label: LABELS[language], highlight: builder.highlight, instruction: builder.instruction, code: builder.build(target) };
}

// `id` is the service as stored, null when the event has none; `service` is its label on screen.
export type Arrival = { id: string | null; service: string; count: number };

export const ARRIVAL_GROUP_KEY = "$metadata.service";
const UNNAMED_SERVICE_LABEL = "unknown";

function serviceId(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}

// The count of events per service since the modal opened, most first.
export function arrivalsFrom(result: Pick<TelemetryQueryResult, "calculations"> | null): Arrival[] {
  const aggregates = result?.calculations?.[0]?.aggregates ?? [];
  const counts = new Map<string | null, number>();
  for (const aggregate of aggregates) {
    const id = serviceId(aggregate.groups.find((group) => group.key === ARRIVAL_GROUP_KEY)?.value);
    counts.set(id, (counts.get(id) ?? 0) + aggregate.value);
  }
  return [...counts.entries()]
    .map(([id, count]) => ({ id, service: id ?? UNNAMED_SERVICE_LABEL, count }))
    .filter((arrival) => arrival.count > 0)
    .sort((a, b) => b.count - a.count);
}

// The services of the events a lake read returned, as the ids `arrivalsFrom` gives them.
export function servicesInEvents(result: Pick<TelemetryQueryResult, "events"> | null): Array<string | null> {
  return [...new Set((result?.events?.events ?? []).map((event) => serviceId(event.$metadata.service)))];
}

// Filters to combine with "or", so a lake read looks only for the services it still waits on. They
// go to the API as they are: the explorer's filter input trims values, and a service name keeps its
// spaces in storage. An event without a service has a null or an empty service.
export function arrivalFilters(ids: Array<string | null>): RequestFilter[] {
  return ids.flatMap((id): RequestFilter[] =>
    id === null
      ? [
          { key: ARRIVAL_GROUP_KEY, type: "string", operation: "is_null" },
          { key: ARRIVAL_GROUP_KEY, type: "string", operation: "eq", value: "" },
        ]
      : [{ key: ARRIVAL_GROUP_KEY, type: "string", operation: "eq", value: id }],
  );
}

export type SendDataStatus = { state: "waiting" } | { state: "storing"; text: string } | { state: "received"; text: string };

function eventCount(count: number): string {
  return `${count.toLocaleString()} ${count === 1 ? "event" : "events"}`;
}

function fromServices(arrivals: Arrival[]): string {
  const [first, ...others] = arrivals;
  if (!first) return "";
  return ` from ${first.service}${others.length > 0 ? ` and ${others.length} other ${others.length === 1 ? "service" : "services"}` : ""}`;
}

// Analytics Engine counts an event within seconds, but the telemetry page shows it only when the
// lake has it, minutes later. Until then the screen says the events are on their way, not that
// Loglane received them.
export function sendDataStatus(arrivals: Arrival[], queryable: ReadonlyArray<string | null>, demoService: string): SendDataStatus {
  if (arrivals.length === 0) return { state: "waiting" };
  const ready = arrivals.filter((arrival) => queryable.includes(arrival.id));
  const readyReal = ready.filter((arrival) => arrival.id !== demoService);
  const first = readyReal[0];
  if (first) return { state: "received", text: `Loglane received ${eventCount(first.count)}${fromServices(readyReal)}.` };
  if (ready.length > 0) return { state: "received", text: "Loglane received the demo events." };
  const real = arrivals.filter((arrival) => arrival.id !== demoService);
  const subject = real.length > 0 ? `${eventCount(real.reduce((sum, arrival) => sum + arrival.count, 0))}${fromServices(real)}` : "the demo events";
  return { state: "storing", text: `Loglane is storing ${subject}. They show in Explorer in about 3 minutes.` };
}

// The traces of one service over the last 15 minutes, so the Send data screen can open the demo trace it just received.
export function serviceTracesQuery(service: string): ExplorerQuery {
  return {
    ...defaultExplorerQuery(),
    view: "traces",
    range: { kind: "relative", ms: 15 * 60_000 },
    filters: [{ key: ARRIVAL_GROUP_KEY, type: "string", operation: "eq", value: service }],
  };
}

// The number of events a count query matched, over every group.
export function totalCount(result: Pick<TelemetryQueryResult, "calculations"> | null): number {
  return (result?.calculations?.[0]?.aggregates ?? []).reduce((sum, aggregate) => sum + aggregate.value, 0);
}

export const AGENT_PROMPT_PREVIEW_LINES = 5;

export function promptPreview(prompt: string, lines = AGENT_PROMPT_PREVIEW_LINES): string {
  return prompt.split("\n").slice(0, lines).join("\n").trim();
}
