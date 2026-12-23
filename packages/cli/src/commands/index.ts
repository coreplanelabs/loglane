import type { Command } from "../command";
import { Registry } from "../registry";
import { accountCommands } from "./account";
import { alertCommands } from "./alerts";
import { datasetCommands } from "./datasets";
import { ingestCommands } from "./ingest";
import { libraryCommands } from "./library";
import { markerCommands } from "./markers";
import { operateCommands } from "./operate";
import { selfHostCommands } from "./self-host";
import { sourceMapCommands } from "./source-maps";
import { telemetryCommands } from "./telemetry";

export const ALL_COMMANDS: Command[] = [
  ...accountCommands,
  ...telemetryCommands,
  ...libraryCommands,
  ...markerCommands,
  ...alertCommands,
  ...datasetCommands,
  ...ingestCommands,
  ...sourceMapCommands,
  ...operateCommands,
  ...selfHostCommands,
];

export function buildRegistry(commands: Command[] = ALL_COMMANDS): Registry {
  const registry = new Registry();
  for (const command of commands) registry.register(command);
  return registry;
}
