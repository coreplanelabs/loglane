---

name: loglane-instrument
description: Send telemetry from a project to Loglane. Use when asked to instrument an app or service, add OpenTelemetry, add tracing or structured logging, connect a project to Loglane, or check why a service's data is not showing in Loglane. Covers OTLP over HTTP and gRPC, plain JSON events, datasets, service names, deploy markers from CI, and verifying the first events arrive.
---

# Instrumenting a project for Loglane

Loglane accepts OpenTelemetry (traces, logs and metrics, OTLP over HTTP with protobuf or JSON, and gRPC) and plain JSON events. A deployment on `logs.example.com` ingests on its subdomains:

| What           | Endpoint                                                                          |
| -------------- | --------------------------------------------------------------------------------- |
| OTLP over HTTP | `https://otel.<domain>` (the SDK appends `/v1/traces`, `/v1/logs`, `/v1/metrics`) |
| OTLP over gRPC | `otel-grpc.<domain>:443` (needs Network → gRPC turned on for the zone)            |
| JSON events    | `https://events.<domain>/v1/<dataset>/<service>`                                  |

Every request needs an **ingest token** (`lli_…`, Settings → Tokens), sent as the `x-loglane-token` header (or `Authorization: Bearer`). The UI's Send data window shows the deployment's exact endpoints and makes the token. An API key (`llk_…`) cannot ingest; an ingest token cannot read.

**Datasets** separate environments or apps in one deployment (`prod`, `staging`, `mobile`): 1–64 letters, digits, `.`, `-`, `_`. OTLP sends it as the `x-loglane-dataset` header; JSON puts it in the path. Without one, OTLP goes to `otel`.

## Steps

1. **Find the services** in the project, and the language, framework and runtime of each (Node, Bun, Deno, Python, Go, Java, .NET, Ruby, Rust, Cloudflare Workers…).
2. **Add the official OpenTelemetry SDK and its auto-instrumentation** for that language, and configure the exporter with environment variables, not code:

   ```sh
   OTEL_EXPORTER_OTLP_ENDPOINT=https://otel.logs.example.com
   OTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf
   OTEL_EXPORTER_OTLP_HEADERS=x-loglane-token=lli_...,x-loglane-dataset=prod
   OTEL_SERVICE_NAME=checkout
   OTEL_RESOURCE_ATTRIBUTES=deployment.environment=production,service.version=1.4.2
   ```

   For a runtime with no working OpenTelemetry SDK, send structured JSON to the events endpoint instead (below).
3. **Capture what an investigation needs:** incoming HTTP requests (route and status), outgoing HTTP and database calls, unhandled errors recorded on the span (`recordException`), and logs that carry the trace id, through the SDK's logs bridge for the project's logger. Set `service.name`, `deployment.environment` and `service.version` on every service.
4. **Keep the token secret:** put it in the environment file or secret store the project already uses (`.env` that is gitignored, `wrangler secret put`, the CI's secrets). Never commit it.
5. **Verify:** start the service, send it one request, and check that the exporter gets a 2xx from Loglane. Then confirm it arrived: in the UI (Explore, filtered on the service), with the CLI (`loglane events --service checkout --last 15m`), or with the `loglane` skill's MCP tools. Data appears within seconds on the fast path; event lists and traces read the lake and can take a minute or two.
6. **Show the diff** and how to see the data. Do not commit unless asked, and ask before changing a dependency that is not for telemetry.

## JSON events

```sh
curl https://events.logs.example.com/v1/prod/checkout \
  -H "x-loglane-token: lli_..." \
  -d '[{"level":"error","message":"payment declined","user.id":42,"duration":120}]'
```

The body can be a JSON object, an array of objects, or a line of text. The service can also go in the `x-loglane-service` header. Vector, Fluent Bit and syslog payloads are recognised from the user agent or a `loglane-data-source` header. Fields `level`, `message`, `error`, `duration`, `traceId` and `requestId` fill Loglane's standard fields; everything else becomes an attribute.

## What gets stored

- Errors become **issues** automatically: an exception on a span, a log with `exception.*` attributes or an error level. Recording exceptions with their stack makes them group well.
- Datasets **scrub secrets** by default (passwords, tokens, cookies, keys, card numbers). Do not rely on it: do not log secrets.
- **Ingest rules** on the dataset can drop noisy events (health checks), sample, or mask attributes before storage. Suggest one when the project logs a lot of low-value events.

## Deploy markers

Mark each deploy so charts show it and regressions can be traced to it. From CI, after the deploy:

```sh
LOGLANE_URL=https://logs.example.com LOGLANE_API_KEY=llk_... \
  loglane markers create --name "deploy $GITHUB_SHA" --type deployment --service checkout
```

`loglane` is the CLI from the Loglane repository (see the `loglane-cli` skill); `curl -X POST https://<domain>/api/v1/markers` with the same key works too. In GitHub Actions, GitLab CI, CircleCI, Buildkite and Vercel the CLI's marker picks up the run's link, commit, ref, repository and actor by itself. The key is an API key (a CI secret), not the ingest token.

## Not showing up?

- 401: wrong or revoked token, or an API key used for ingest.
- 403 on a new dataset: the deployment caps how many datasets events can create (100); create it in Settings → Datasets.
- 2xx but nothing in Explore: check the time range and the dataset filter, check the dataset's Accept events setting and its ingest rules (`datasetsTest` shows what a sample event becomes), and allow a minute for the lake.
- gRPC fails: the zone's gRPC setting is off; use OTLP over HTTP.
