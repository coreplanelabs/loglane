import { expect, test } from "bun:test";
import * as hegel from "@hegeldev/hegel";
import * as gs from "@hegeldev/hegel/generators";
import { parseHeaders } from "./headers";
import { parseUserAgent } from "./user-agent";

const WEBKIT = "AppleWebKit/537.36 (KHTML, like Gecko)";
const IOS_WEBKIT = "AppleWebKit/605.1.15 (KHTML, like Gecko)";

// Where a browser runs, as browsers write it, given the version of the operating system.
const DESKTOPS: Array<[os: string, platform: (version: string) => string, versioned: boolean]> = [
  ["Windows", (v) => `Windows NT ${v}; Win64; x64`, true],
  ["Mac OS", (v) => `Macintosh; Intel Mac OS X ${v.replaceAll(".", "_")}`, true],
  ["Linux", () => "X11; Linux x86_64", false],
  ["Ubuntu", () => "X11; Ubuntu; Linux x86_64", false],
];
// What a browser sends on a platform, given its own version. Most also name the browsers they are built on.
const ON_DESKTOP: Array<[browser: string, ua: (platform: string, version: string) => string]> = [
  ["Chrome", (p, v) => `Mozilla/5.0 (${p}) ${WEBKIT} Chrome/${v} Safari/537.36`],
  ["Edge", (p, v) => `Mozilla/5.0 (${p}) ${WEBKIT} Chrome/120.0.0.0 Safari/537.36 Edg/${v}`],
  ["Opera", (p, v) => `Mozilla/5.0 (${p}) ${WEBKIT} Chrome/120.0.0.0 Safari/537.36 OPR/${v}`],
  ["Firefox", (p, v) => `Mozilla/5.0 (${p}; rv:109.0) Gecko/20100101 Firefox/${v}`],
  ["Safari", (p, v) => `Mozilla/5.0 (${p}) ${IOS_WEBKIT} Version/${v} Safari/605.1.15`],
];
const ON_ANDROID: typeof ON_DESKTOP = [
  ["Chrome", (p, v) => `Mozilla/5.0 (${p}) ${WEBKIT} Chrome/${v} Mobile Safari/537.36`],
  ["Edge", (p, v) => `Mozilla/5.0 (${p}) ${WEBKIT} Chrome/120.0.0.0 Mobile Safari/537.36 EdgA/${v}`],
  ["Opera", (p, v) => `Mozilla/5.0 (${p}) ${WEBKIT} Chrome/120.0.0.0 Mobile Safari/537.36 OPR/${v}`],
];
const ON_IOS: typeof ON_DESKTOP = [
  ["Safari", (p, v) => `Mozilla/5.0 (${p}) ${IOS_WEBKIT} Version/${v} Mobile/15E148 Safari/604.1`],
  ["Chrome", (p, v) => `Mozilla/5.0 (${p}) ${IOS_WEBKIT} CriOS/${v} Mobile/15E148 Safari/604.1`],
  ["Edge", (p, v) => `Mozilla/5.0 (${p}) ${IOS_WEBKIT} Version/17.0 EdgiOS/${v} Mobile/15E148 Safari/604.1`],
  ["Firefox", (p, v) => `Mozilla/5.0 (${p}) ${IOS_WEBKIT} FxiOS/${v} Mobile/15E148 Safari/605.1.15`],
];
const versions = gs.fromRegex("[1-9][0-9]{0,2}(\\.[0-9]{1,4}){0,3}", { fullmatch: true });

test("a browser is named with its own version, not the ones it is built on, and so is its system", () =>
  hegel.test(
    (tc) => {
      const version = tc.draw(versions, "version");
      const system = tc.draw(versions, "system");
      const on = tc.draw(gs.sampledFrom(["desktop", "android", "iphone", "ipad"] as const), "on");
      if (on === "desktop") {
        const [os, platform, versioned] = tc.draw(gs.sampledFrom(DESKTOPS), "platform");
        const [name, ua] = tc.draw(gs.sampledFrom(ON_DESKTOP), "browser");
        expect(parseUserAgent(ua(platform(system), version))).toEqual({
          deviceType: "desktop",
          browser: { name, version },
          os: { name: os, version: versioned ? system : "" },
        });
        return;
      }
      const [name, ua] = tc.draw(gs.sampledFrom(on === "android" ? ON_ANDROID : ON_IOS), "browser");
      const platform = {
        android: `Linux; Android ${system}; Pixel 8`,
        iphone: `iPhone; CPU iPhone OS ${system.replaceAll(".", "_")} like Mac OS X`,
        ipad: `iPad; CPU OS ${system.replaceAll(".", "_")} like Mac OS X`,
      }[on];
      expect(parseUserAgent(ua(platform, version))).toEqual({
        deviceType: on === "ipad" ? "tablet" : "mobile",
        browser: { name, version },
        os: { name: on === "android" ? "Android" : "iOS", version: system },
      });
    },
    { testCases: 300 },
  ));

test("an HTTP client is named with its version", () =>
  hegel.test((tc) => {
    const version = tc.draw(versions, "version");
    const [prefix, name] = tc.draw(
      gs.sampledFrom([
        ["Go-http-client/", "Go"],
        ["PostmanRuntime/", "Postman"],
        ["insomnia/", "Insomnia"],
        ["curl/", "cURL"],
        ["Wget/", "Wget"],
        ["axios/", "Axios"],
        ["okhttp/", "OkHttp"],
        ["Bun/", "Bun"],
        ["Deno/", "Deno"],
        ["Java/", "Java"],
        ["Ruby/", "Ruby"],
        ["node/v", "Node.js"],
        ["nodejs/", "Node.js"],
      ] as const),
      "client",
    );
    expect(parseUserAgent(`${prefix}${version}`).browser).toEqual({ name, version });
  }));

test("any user agent gives a device and no error, and a version only with a name", () =>
  hegel.test(
    (tc) => {
      const piece = gs.oneOf(gs.text({ maxSize: 12 }), gs.sampledFrom(["Chrome/", "Version/", "Safari", "Mac OS X ", "CPU OS ", "Android ", "bot", "lambda", "1_2.3", " (", "; "]));
      const { deviceType, browser, os } = parseUserAgent(tc.draw(gs.arrays(piece, { maxSize: 12 }), "pieces").join(""));
      expect(deviceType).not.toBe("");
      for (const { name, version } of [browser, os]) if (!name) expect(version).toBe("");
    },
    { testCases: 300 },
  ));

test("the headers' library is the one the client named, not the device's model", () => {
  const headers = { "user-agent": "Mozilla/5.0 (Linux; Android 14; Pixel 8)", library: "@loglane/react-rum", "sec-ch-ua-model": "Pixel 8", "sec-ch-ua-platform": "Android" };
  expect(parseHeaders(new Request("https://events.example.com/v1/web", { headers }))).toMatchObject({
    library: "@loglane/react-rum",
    platform: "Android",
    platformModel: "Pixel 8",
    deviceType: "mobile",
    os: "Android",
    osVersion: "14",
  });
});
