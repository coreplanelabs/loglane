import { flatten } from "flat";
import * as relaxed from "relaxed-json";
import { escapeSpecialCharacters, possibleLogLevelKeys, possibleRequestIdKeys, possibleTraceIdKeys, toBoolean, toNumber } from "@loglane/telemetry/operations";

export function tryParseLambdaMessage(message: string): { [key: string]: string | number | boolean } {
  const res = parse(message);
  if (res !== null && typeof res === "object") {
    return enrichSource(res as Record<string, unknown>) as { [key: string]: string | number | boolean };
  }
  return { "@message": res as string };
}

function enrichSource(res: Record<string, unknown>): Record<string, unknown> {
  Object.keys(res).forEach((key) => {
    const lowerCase = key.toLocaleLowerCase();
    if (typeof res[key] === "string") {
      res[key] = escapeSpecialCharacters(res[key] as string);
      if (possibleRequestIdKeys.includes(lowerCase)) res["@requestId"] = res[key];
      if (possibleLogLevelKeys.includes(lowerCase)) res.LogLevel = res[key];
      if (possibleTraceIdKeys.includes(lowerCase)) res.traceId = extractTraceId(res[key] as string);
      if (key === "type") {
        if (res[key] === "stdout") res.LogLevel = "info";
        if (res[key] === "stderr") res.LogLevel = "error";
      }
    }
  });

  if (typeof res["@message.message"] === "string" && ["loglane:trigger", "loglane:response"].includes(res["@message.message"])) {
    res["@type"] = res["@message.message"];
  }

  if (res["@message.data.errorMessage"]) {
    res["@type"] = "failure";
  }

  if (res["@timeout"]) {
    res["@type"] = "timeout";
  }

  return res;
}

export function extractTraceId(input: string | undefined): string | undefined {
  // Regular expression to match the trace ID in the format 'Root=<trace_id>'
  const match = input?.match(/Root=([^;]+)/);
  return match ? match[1] : input;
}

export function parse(message: string): Record<string, unknown> | ParsedJsonMessage | string {
  const parsed = tryParseJSON(message);
  if (typeof parsed !== "string") {
    return parsed;
  }

  if (message.startsWith("START") || message.startsWith("END") || message.startsWith("REPORT")) {
    const res = tryParseLambdaMeta(message);
    if (res.success) {
      return res.data;
    }
    return message;
  }

  if (message.startsWith("INIT_START")) {
    const res = tryParseInitString(message);
    if (res.success) {
      return res.data;
    }
    return message;
  }

  const val = tryParseKnownMessageType(message);
  if (typeof val !== "string") {
    return val;
  }

  const p = parseKeyVal(message);
  if (typeof p !== "string") {
    return p;
  }

  return parseMixedJsonMessage(message);
}

export function tryParseJSON(message: string): { [key: string]: string | number | boolean } | string {
  try {
    const parsed = relaxed.parse(message);
    if (parsed && typeof parsed === "object") {
      return flatten(parsed);
    }
  } catch (_e) {}
  return message;
}

function tryParseKnownMessageType(message: string): { [key: string]: string | number | boolean } | string {
  const { data, success } = tryParseTimeoutErrorMessage(message);
  if (success) return data as { [key: string]: string | number | boolean } | string;

  const nodeLogMessage = /^([0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}.[0-9]{3}Z)\s+(\S+)\s+(\S+)\s+(.+)$/;
  const match = message.replace(/(\r\n|\n|\r)/gm, " ").match(nodeLogMessage);
  if (match !== null) {
    const message = tryParseJSON(match[4]);
    let requestId = checkUndefinedString(match[2]);
    let LogLevel: string | undefined = match[3];

    if (requestId && !isValidAwsRequestId(requestId)) {
      requestId = undefined;
      LogLevel = "INFO";
    }

    if (typeof message === "string") {
      const message = parseMixedJsonMessage(match[4]);

      return flatten({
        "@timestamp": match[1],
        "@requestId": requestId,
        LogLevel,
        "@message": message,
      });
    }
    return flatten({
      "@timestamp": match[1],
      "@requestId": requestId,
      LogLevel,
      "@message": message,
    });
  }

  const pythonLogMessage = /^\[([A-Z]+)\]\s+([0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]+.[0-9]+Z)\s+([0-9a-f-]+)\s+(.+)$/;

  const pythonMatch = message.replace(/(\r\n|\n|\r)/gm, " ").match(pythonLogMessage);

  if (pythonMatch !== null) {
    const message = tryParseJSON(pythonMatch[4]);
    let requestId = checkUndefinedString(pythonMatch[3]);
    let LogLevel: string | undefined = pythonMatch[1];

    if (requestId && !isValidAwsRequestId(requestId)) {
      requestId = undefined;
      LogLevel = "INFO";
    }

    if (typeof message === "string") {
      const message = parseMixedJsonMessage(pythonMatch[4]);

      return flatten({
        "@timestamp": pythonMatch[2],
        "@requestId": requestId,
        LogLevel,
        "@message": message,
      });
    }
    return flatten({
      "@timestamp": pythonMatch[2],
      "@requestId": requestId,
      LogLevel,
      "@message": message,
    });
  }
  return tryParseJSON(message);
}

function checkUndefinedString(val: string): string | undefined {
  return val === "undefined" ? undefined : val;
}

function isValidAwsRequestId(input: string): boolean {
  const regex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  return regex.test(input);
}

function tryParseTimeoutErrorMessage(message: string): { data: string | Record<string, unknown>; success: boolean } {
  const timeoutRegex = /^([0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}.[0-9]{3}Z)\s+(\S+)\s+(Task timed out after)\s+(\S+)\s+(seconds)/;
  const match = message.replace(/(\r\n|\n|\r)/gm, " ").match(timeoutRegex);
  if (match !== null) {
    return {
      data: {
        "@timestamp": match[1],
        "@requestId": match[2],
        "@timedOut": true,
        "@message": `${match[3]} ${match[4]} ${match[5]}`,
        "@timeout": toNumber(match[4]) || toBoolean(match[4]),
      },
      success: true,
    };
  }
  return { data: message, success: false };
}

// INIT_START Runtime Version: nodejs:16.v15	Runtime Version ARN: arn:aws:lambda:eu-west-1::runtime:633b15b242266e5e4458dc84fccf74625286aea12ed53c44c84665553fc75a3c
export function tryParseInitString(message: string): { data: string | Record<string, unknown>; success: boolean } {
  const regex = /(\w+):\s+([^\s]+)/g;
  const matches = [...message.replaceAll(" Version", "").replaceAll(" ARN", "ARN").matchAll(regex)];

  if (!matches.length) {
    return { success: false, data: message };
  }

  const fields = matches.reduce(
    (acc, match) => {
      const [, key, value] = match;
      acc[`@${key.toLowerCase()}`] = value.trim();
      return acc;
    },
    {} as Record<string, unknown>,
  );

  return {
    success: true,
    data: {
      "@type": "INIT_START",
      ...fields,
    },
  };
}

export function tryParseLambdaMeta(message: string): { success: boolean; data: Record<string, unknown> } {
  // Example: REPORT RequestId: 5d06ae4f-1f9f-4501-b133-6e8ae35d681f	Duration: 50.18 ms	Billed Duration: 51 ms	Memory Size: 1024 MB	Max Memory Used: 71 MB	/// XRAY TraceId: 1-6173e490-6d09b3ed3f13cad452785f86	SegmentId: 3908c0b63c291d1d	Sampled: true
  const requestRegexp = /^([A-Z]+)(.+)$/;
  const type = message.split(" ")[0];
  const m = message
    // remove units and new lines
    .replace(/(MB|ms|\n|\r)/g, "")
    // edge cases, add a space before such that they don't get concatenated to the previous field; this is garbage
    .replace(/Duration/, " Duration")
    .replace(/Sampled/, " Sampled")
    .replace(/Segment/, " Segment")
    .replace(/Version/, " Version")
    // remove tabulations
    .replace(/\t/g, " ")
    .replace(/[^\s]*/, `${type} `)
    // remove space between words
    .replace(/([a-zA-Z])\s(?=[A-Z])/g, "$1");

  const match = m.match(requestRegexp);
  let $type: string | null = null;
  const data: [string, string][] = [];
  if (match != null) {
    $type = match[1];
    const dataString = match[2];
    const dataRegexp = / ([^: ]+): ([^: ]+)/g;
    let dataMatch = dataRegexp.exec(dataString);
    while (dataMatch) {
      data.push([dataMatch[1], dataMatch[2]]);
      dataMatch = dataRegexp.exec(dataString);
    }
  }
  const requestJson: Record<string, unknown> = {};
  requestJson["@type"] = $type;
  data.forEach((d) => {
    requestJson[prependAt(d[0])] = toNumber(d[1]) || toBoolean(d[1]);
  });
  return {
    success: match != null,
    data: requestJson,
  };
}

function prependAt(s: string) {
  return `@${s.charAt(0).toLowerCase() + s.slice(1)}`;
}

export function parseKeyVal(message: string): { [key: string]: string | number | boolean } | string {
  const regex = /([^:,]+):(?!\/\/)([^\0]+?)(?=,[^,]+:|$)/gim;

  const test = regex.test(message);
  if (!test) return message;
  return getMatches(message, regex) as { [key: string]: string | number | boolean } | string;
}

function getMatches(str: string, regex: RegExp) {
  const matches: Record<string, unknown> = {};
  for (const match of str.matchAll(regex)) {
    matches[(match[1] as string).trim()] = (match[2] as string).trim();
  }
  return Object.keys(matches).length > 0 ? matches : str;
}

const findJsonStringRangeIndex = (message: string | undefined): { start: number | null; end: number | null } => {
  if (!message) {
    return { start: null, end: null };
  }

  const startIndex = message?.indexOf("{");

  if (startIndex < 0) {
    return { start: null, end: null };
  }

  let endPositionIndex = -1;
  for (let i = startIndex; i < message.length; i++) {
    if (message.charAt(i) === "}") {
      endPositionIndex = i;
    }
  }

  if (endPositionIndex < 0) {
    return { start: startIndex, end: null };
  }

  return { start: startIndex, end: endPositionIndex };
};

const sanitizeString = (str: string) => {
  const strTrimmed = str.trim();

  if (strTrimmed.endsWith(":")) {
    return strTrimmed.substring(0, strTrimmed.length - 1).trimEnd();
  }

  return strTrimmed;
};

export interface ParsedJsonMessage {
  message: string;
  data?: { [key: string]: string | number | boolean };
}

export function parseMixedJsonMessage(message: string): ParsedJsonMessage {
  const { start, end } = findJsonStringRangeIndex(message);
  if (start == null || end == null) {
    return {
      message,
    };
  }

  const jsonDataString = message.substring(start, end + 1);

  let s = message.substring(0, start);
  // If there is text after the JSON
  if (message.length > end + 1) {
    s += ` - ${message.substring(end + 1, message.length)}`;
  }

  try {
    return {
      message: sanitizeString(s),
      data: flatten(relaxed.parse(jsonDataString)),
    };
  } catch (_err) {
    return {
      message,
    };
  }
}

export function parseApiGatewaySource(source: { [key: string]: string | number | boolean }): { [k: string]: string | number | boolean } {
  const res = {} as { [key: string]: string | number | boolean };
  const keys = Object.keys(source);
  keys.forEach((key) => {
    const d = Number(source[key]);
    if (Number.isNaN(d)) {
      res[key] = source[key];
      return;
    }
    res[key] = d;
  });

  return res;
}
