import { expect, test } from "bun:test";
import { isValidSlug, slugify } from "./slugify";
import { nameFromEmail, workspaceIdentityFromUser } from "./workspace-name";

test("a work address names the workspace after the company, anyone else after themselves", () => {
  expect(workspaceIdentityFromUser({ email: "jane@acme.com" })).toEqual({ name: "Acme", slug: "acme" });
  expect(workspaceIdentityFromUser({ email: "jane.doe@gmail.com" })).toEqual({ name: "Jane's Workspace", slug: "janes-workspace" });
  expect(workspaceIdentityFromUser({ email: "x9@gmail.com", name: "Ada Lovelace" }).name).toBe("Ada's Workspace");
  expect(workspaceIdentityFromUser({ email: "x9@gmail.com" }).name).toBe("My Workspace");
  expect(workspaceIdentityFromUser({ email: "a@hp.com" }).name).toBe("Hp Workspace");
});

test("slugs are lowercased and dashed, and reserved words get a suffix", () => {
  expect(slugify("Hello World")).toBe("hello-world");
  expect(slugify("settings")).toMatch(/^settings-[a-z0-9]{6}$/);
  expect(isValidSlug("acme")).toBe(true);
  expect(isValidSlug("login")).toBe(false);
  expect(isValidSlug("Acme")).toBe(false);
});

test("a slug holds only url-safe characters, whatever the name is written in", () => {
  expect(slugify("Acme | EU")).toBe("acme-eu");
  expect(slugify("a/b?c#d")).toMatch(/^[a-z0-9_-]+$/);
  expect(slugify("日本語")).toMatch(/^[a-z0-9]{8}$/);
});

test("a name comes from the address, without its tag, and not from one with digits", () => {
  expect(nameFromEmail("ada@example.com")).toBe("Ada");
  expect(nameFromEmail("jane.doe+news@acme.com")).toBe("Jane Doe");
  expect(nameFromEmail("jane+2024@acme.com")).toBe("Jane");
  expect(nameFromEmail("jx92@acme.com")).toBeNull();
});
