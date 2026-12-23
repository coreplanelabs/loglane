import { positional, str } from "../args";
import type { Command } from "../command";
import type { Context } from "../context";
import { CLIError, ExitCode } from "../errors";
import { parseJson, readJsonSource } from "./helpers";

/** The events endpoint: --endpoint, LOGLANE_INGEST_URL, or the one the deployment's settings report. */
async function eventsEndpoint(ctx: Context, flag: string | undefined): Promise<string> {
  const explicit = flag ?? ctx.env.LOGLANE_INGEST_URL;
  if (explicit) return explicit.replace(/\/+$/, "");
  if (ctx.settings.resolved.url && ctx.settings.resolved.apiKey) {
    const settings = await ctx.client().get<{ endpoints?: { events?: string } }>(await ctx.wsPath("settings"));
    if (settings.endpoints?.events) return settings.endpoints.events.replace(/\/+$/, "");
  }
  throw new CLIError("No ingest endpoint", ExitCode.USAGE, "Pass --endpoint https://events.loglane.example.com, set LOGLANE_INGEST_URL, or log in so it can be looked up");
}

export function ingestUrl(endpoint: string, dataset: string, service?: string): string {
  return `${endpoint}/v1/${encodeURIComponent(dataset)}${service ? `/${encodeURIComponent(service)}` : ""}`;
}

export const ingestCommands: Command[] = [
  {
    name: "ingest send",
    description: "Send one JSON event or an array of events with an ingest token",
    positional: [{ name: "json", description: "The event(s) inline; or use --file, or pipe to stdin", required: false }],
    options: [
      { flag: "--dataset <slug>", description: "Dataset to write to (env LOGLANE_DATASET)" },
      { flag: "--token <token>", description: "Ingest token (env LOGLANE_INGEST_TOKEN)" },
      { flag: "--service <name>", description: "Service name for the events" },
      { flag: "--file <path|->", description: "Read the event(s) from a file, or stdin with -" },
      { flag: "--endpoint <url>", description: "Events endpoint (env LOGLANE_INGEST_URL; default from settings)" },
    ],
    examples: [
      `loglane ingest send --dataset app --token $LOGLANE_INGEST_TOKEN '{"message":"hello","level":"info"}'`,
      "cat events.json | loglane ingest send --dataset app --service worker --file -",
      "LOGLANE_INGEST_URL=https://events.loglane.example.com loglane ingest send --dataset app --file event.json",
    ],
    async execute(ctx, args) {
      const token = str(args, "token") ?? ctx.env.LOGLANE_INGEST_TOKEN;
      if (!token) throw new CLIError("Missing the ingest token", ExitCode.AUTH, "Pass --token or set LOGLANE_INGEST_TOKEN. Create one with `loglane tokens create <name>`");
      const dataset = str(args, "dataset") ?? ctx.env.LOGLANE_DATASET;
      if (!dataset) throw new CLIError("Missing --dataset", ExitCode.USAGE);
      const inline = args.positional.length ? positional(args, 0, "json") : undefined;
      const file = str(args, "file") ?? (inline === undefined && !ctx.deps.stdinTTY ? "-" : undefined);
      if (inline === undefined && !file) throw new CLIError("Missing the event", ExitCode.USAGE, "Pass it inline, with --file, or on stdin");
      const events = inline !== undefined ? parseJson(inline, "The event") : await readJsonSource(ctx, file as string);
      if (typeof events !== "object" || events === null) throw new CLIError("Send a JSON object or an array of objects", ExitCode.USAGE);
      const endpoint = await eventsEndpoint(ctx, str(args, "endpoint"));
      const url = ingestUrl(endpoint, dataset, str(args, "service"));
      const count = Array.isArray(events) ? events.length : 1;
      const response = await ctx.clientFor(endpoint).request({ method: "POST", path: url, body: events, noAuth: true, headers: { authorization: `Bearer ${token}` } });
      ctx.done(response, `Sent ${count} event${count === 1 ? "" : "s"} to ${dataset}`);
    },
  },
];
