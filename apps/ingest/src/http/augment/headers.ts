import type { HeadersMetadata } from "@loglane/receptors";
import { parseUserAgent } from "./user-agent";

export function parseHeaders(req: Request): HeadersMetadata {
  const headers = getAllHeaders(req);
  const ua = req.headers.get("user-agent") || "";
  const device = parseUserAgent(ua);
  return {
    platform: headers["sec-ch-ua-platform"],
    platformModel: headers["sec-ch-ua-model"],
    library: headers["sec-ch-ua-model"],
    platformVersion: headers["sec-ch-ua-platform-version"],
    country: req.cf?.country as string,
    city: req.cf?.city as string,
    timezone: req.cf?.timezone as string,
    region: req.cf?.regionCode as string,
    deviceType: device.deviceType,
    deviceId: "",
    browser: device.browser.name,
    os: device.os.name,
    osVersion: device.os.version,
    browserVersion: device.browser.version,
  };
}

export function getAllHeaders(req: Request) {
  const headers = new Headers(req.headers);
  const headerObj: Record<string, string> = {};

  headers.forEach((value, key) => {
    headerObj[key.toLowerCase()] = value;
  });

  return headerObj;
}
