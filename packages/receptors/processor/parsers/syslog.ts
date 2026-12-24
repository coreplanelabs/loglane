import * as logger from "@loglane/core/logger";
import { escapeSpecialCharacters, findMessageField, findTimestampField } from "@loglane/telemetry/operations";
import dayjs from "dayjs";
import CustomParseFormat from "dayjs/plugin/customParseFormat";
import { flatten } from "flat";
import type { ParsedJsonMessage } from "./serverless";

dayjs.extend(CustomParseFormat);

export interface MinimalLogInfo {
  timestamp: number; // ISO 8601
  level: LogLevels;
  message: string;
  namespace: string;
  service?: string;
  stacktrace?: string[];
  error?: string;
}

export function tryParseMessage(s: string, fallbackTimestampInput?: number): MinimalLogInfo {
  const fallbackTimestamp = fallbackTimestampInput ?? Date.now();
  const detectedFormat = detectLogFormat(s);
  switch (detectedFormat) {
    case LogFormat.JSON:
      return tryParseJSON(s, fallbackTimestamp);
    case LogFormat.CLF:
      return tryParseCLF(s, fallbackTimestamp);
    case LogFormat.CustomLogFormat:
      return tryExtractCustomLogFormat(s, fallbackTimestamp);
    default:
      return plainParser(s, fallbackTimestamp);
  }
}

enum LogFormat {
  JSON = "json",
  CLF = "clf",
  CustomLogFormat = "custom",
  Unknown = "unknown",
}

function detectLogFormat(s: string): LogFormat {
  const firstChar = s[0];
  if (firstChar === "{") {
    return LogFormat.JSON;
  }

  // Common Log Format starts with an IP address
  if (/^\d{0,3}\.\d{0,3}.\d{0,3}.\d{0,3} /.test(s)) {
    return LogFormat.CLF;
  }
  // check if starts with date
  if (/^\d{4}-\d{2}-\d{2}\s\d{2}:\d{2}:\d{2}\s\+\d{4}/.test(s)) {
    return LogFormat.CustomLogFormat;
  }

  return LogFormat.Unknown;
}

function tryParseJSON(s: string, fallbackTimestamp: number): MinimalLogInfo {
  try {
    const parsed = JSON.parse(s);
    const message = findMessageField(parsed)?.value || s;
    const timestamp = findTimestampField(parsed);
    const level = parseLogLevel(parsed.level);
    return {
      message,
      timestamp: parseTimestamp(timestamp, fallbackTimestamp),
      level,
      stacktrace: parseStackTrace(parsed.stacktrace),
      namespace: parsed.namespace || "",
      service: parsed.service,
    };
  } catch (_e) {
    return {
      message: s,
      timestamp: fallbackTimestamp,
      level: "info",
      namespace: "",
      service: undefined,
    };
  }
}

// Common Log Format
function tryParseCLF(s: string, fallbackTimestamp: number): MinimalLogInfo {
  // example: 192.168.1.100 - - [10/Oct/2023:15:30:45 +0000] "GET /index.html HTTP/1.1" 200 1024 "http://example.com" "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/123.0.4567.89 Safari/537.36"
  const [, _IPv4, , , date, _request, _status, _responseSize, _referrer, message] = s.match(/^(\S+) (\S+) (\S+) \[([\s\S]+)\] "([^"]+)" (\S+) (\S+) "([^"]+)" "([^"]+)"/) || [];

  const timeFormat = "DD/MMM/YYYY:HH:mm:ss ZZ";

  const parsedTimestamp = dayjs(date, timeFormat).valueOf();
  if (!parsedTimestamp) {
    logger.info("Failed to parse timestamp", { date, timeFormat, parsedTimestamp });
  }
  return {
    timestamp: parsedTimestamp || fallbackTimestamp,
    level: "info",
    message,
    namespace: "",
    service: undefined,
  };
}

function tryExtractCustomLogFormat(s: string, fallbackTimestamp: number): MinimalLogInfo {
  // 2023-10-13 08:46:00 +0000 [info]: #0 listening port port=24224 bind=\"0.0.0.0\"
  const [, date, level, message] = s.match(/(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} [+-]\d{4}) \[(info|error|warn|debug|trace)\]: (.+)/) || [];
  const parsedTimestamp = dayjs(date, "YYYY-MM-DD HH:mm:ss ZZ").valueOf();
  if (!parsedTimestamp) {
    logger.info("Failed to parse timestamp", { date, parsedTimestamp });
  }
  return {
    timestamp: parsedTimestamp || fallbackTimestamp,
    level: parseLogLevel(level),
    message: message || s,
    namespace: "",
    service: undefined,
  };
}

function plainParser(s: string, fallbackTimestamp: number): MinimalLogInfo {
  return {
    timestamp: fallbackTimestamp,
    level: "info",
    message: s,
    namespace: "",
    service: undefined,
  };
}

export function parseStackTrace(s: string | undefined): string[] {
  if (!s) {
    return [];
  }
  return s.split("\n").map((s) => s.trim());
}

export type LogLevels = "info" | "error" | "warning" | "debug" | "critical" | "alert" | "emergency" | "fatal";

export function parseLogLevel(s: string | undefined): LogLevels {
  switch (s?.toLowerCase()) {
    case "0":
    case "debug":
      return "debug";
    case "1":
    case "warning":
    case "warn":
      return "warning";
    case "2":
    case "critical":
    case "crit":
      return "critical";
    case "f":
    case "fatal":
    case "3":
    case "error":
    case "err":
      return "error";
    case "4":
    case "alert":
      return "alert";
    case "5":
    case "emergency":
      return "emergency";
    default:
      return "info";
  }
}

export function parseTimestamp(s: unknown, fallbackTimestampInput?: number): number {
  const fallbackTimestamp = fallbackTimestampInput || Date.now();
  if (typeof s !== "number" && typeof s !== "string") return fallbackTimestamp;
  // A number below 10 billion is probably in seconds, and one above it in milliseconds.
  const parsed = dayjs(typeof s === "number" && s < 9_999_999_999 ? s * 1000 : s).valueOf();
  return Number.isFinite(parsed) ? parsed : fallbackTimestamp;
}

export function sanitiseLog(event: Record<string, unknown>) {
  const found = findMessageField(event);
  // Without a message there is nothing to parse; the event's other fields are kept.
  if (found === undefined) return { ...(event as Record<string, string | number | boolean | undefined>) };
  const message = found.value;
  const flatLog = tryGetLog(message, String(event.source ?? ""));
  const result: Record<string, string | number | boolean | undefined> = { ...(event as Record<string, string | number | boolean | undefined>) };
  if (!("@message" in flatLog) || flatLog["@message"] !== message) delete result[found.field];
  for (const [key, value] of Object.entries(flatLog as { [key: string]: string | number | boolean | undefined })) {
    result[key] = typeof value === "string" ? escapeSpecialCharacters(value) : value;
  }
  return result;
}

// Reads `<timestamp> [<level>] <message>`. The level ends at the last "] " that has text after it on its line. Senders
// choose this text, so it is searched by position: one regex for the whole shape takes quadratic time on a hostile line.
function parseBracketedLine(s: string): { timestamp: string; level: string; message: string } | null {
  const open = s.search(/\S \[/) + 1;
  if (open === 0) return null;
  const level = open + 2;
  let close = s.lastIndexOf("] ");
  while (close > level && !/^./.test(s.slice(close + 2, close + 3))) close = s.lastIndexOf("] ", close - 1);
  if (close <= level) return null;
  return {
    timestamp: s.slice(0, open).split(/\s/).at(-1) ?? "",
    level: s.slice(level, close),
    message: s.slice(close + 2).split(/[\n\r\u2028\u2029]/, 1)[0] ?? "",
  };
}

function tryGetLog(logStr: string, source: string): Record<string, unknown> {
  try {
    return flatten({
      LogLevel: source === "stderr" ? "ERROR" : "INFO",
      ...JSON.parse(logStr),
    });
  } catch (_e) {
    const line = parseBracketedLine(logStr);
    if (!line) {
      logger.info("Found key without value", { logStr, source });
      return flatten({
        LogLevel: source === "stderr" ? "ERROR" : "INFO",
        "@message": logStr,
      });
    }
    return flatten({
      "@timestamp": line.timestamp,
      LogLevel: line.level,
      "@message": line.message,
    });
  }
}

// Given an instance of ParsedJsonMessage such as:
// {
//     message: "hello",
//     data: {
//       "@timestamp": "2021-08-05T14:00:00.000Z",
//       "log.level": "INFO",
//     }
//   }
// produce a "source" object such as:
// {
//   "@timestamp": "2021-08-05T14:00:00.000Z",
//   "log.level": "INFO",
//   "@message": "hello"
// }
export function produceSourceField(obj: ParsedJsonMessage) {
  if (!obj.data) return { "@message": obj.message };
  // spreads source field of "obj.data" and ensures that "message" field is not present
  const { message, ...source } = obj.data;
  if (obj.message) {
    source["@message"] = obj.message;
  } else {
    const opt = findMessageField(obj.data);
    if (opt) {
      source["@message"] = opt.value;
    }
  }
  return source;
}
