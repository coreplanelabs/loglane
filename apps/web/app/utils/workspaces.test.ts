import { expect, test } from "bun:test";
import { landingPath, localPath, pathInWorkspace, slugFromName, slugProblem, workspacePath } from "./workspaces";

test("workspacePath puts the slug in front of app paths and leaves anything else alone", () => {
  expect(workspacePath("acme", "/explore?q=abc")).toBe("/acme/explore?q=abc");
  expect(workspacePath("acme", "/")).toBe("/acme");
  expect(workspacePath("acme", { path: "/services/api", query: { last: "1" } })).toEqual({ path: "/acme/services/api", query: { last: "1" } });
  expect(workspacePath("acme", "https://example.com/explore")).toBe("https://example.com/explore");
  expect(workspacePath("acme", "//evil.example")).toBe("//evil.example");
  expect(workspacePath("acme", { query: { tab: "x" } })).toEqual({ query: { tab: "x" } });
  expect(workspacePath("acme", null)).toBeNull();
});

test("pathInWorkspace drops the slug", () => {
  expect(pathInWorkspace("/acme/settings/tokens")).toBe("/settings/tokens");
  expect(pathInWorkspace("/acme")).toBe("/");
  expect(pathInWorkspace("/acme?x=1")).toBe("?x=1");
});

test("slugFromName suggests a slug the person can still change", () => {
  expect(slugFromName("Acme Corp")).toBe("acme-corp");
  expect(slugFromName("  Café & Co.  ")).toBe("cafe-co");
  expect(slugFromName("--Hello__World--")).toBe("hello__world");
});

test("slugProblem says why a slug cannot be used", () => {
  expect(slugProblem("acme")).toBeNull();
  expect(slugProblem("ab")).not.toBeNull();
  expect(slugProblem("Acme")).not.toBeNull();
  expect(slugProblem("settings")).not.toBeNull();
  expect(slugProblem("a--b")).not.toBeNull();
});

test("landingPath prefers the page that asked, then the landing's workspace", () => {
  expect(landingPath({ kind: "existing", workspaceSlug: "acme" }, "/acme/dashboards")).toBe("/acme/dashboards");
  expect(landingPath({ kind: "existing", workspaceSlug: "acme" }, "/")).toBe("/acme");
  expect(landingPath(undefined, null)).toBe("/");
});

test("localPath keeps a path in this app and refuses anything a browser would take to another host", () => {
  expect(localPath("/acme/explore?q=1#top")).toBe("/acme/explore?q=1#top");
  for (const path of ["//evil.com", "/\\evil.com", "/\t/evil.com", "https://evil.com", "explore"]) expect(localPath(path)).toBe("/");
});
