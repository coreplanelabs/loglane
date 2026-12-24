import { expect, test } from "bun:test";
import { app } from "../app";
import { testCtx, testEnv, testMember } from "../test-env";

const ID = "7d0f3c1e-52c4-4d0e-9a51-0c6f2f3b8a11";
const map = { version: 3, file: "app.js", sources: ["src/cart.ts"], sourcesContent: ["const secret = 1"], names: ["pay"], mappings: "AAAAA" };

async function signedIn(bucket = true) {
  const stored = new Map<string, string>();
  const SOURCE_MAPS = { put: async (key: string, body: Uint8Array) => void stored.set(key, new TextDecoder().decode(body)) } as unknown as R2Bucket;
  const env = testEnv(bucket ? { SOURCE_MAPS } : {});
  const ada = await testMember(env, app);
  return { env, ada, ws: ada.workspace.id, stored };
}

test("a map is stored under its workspace and debug ID, without the source code", async () => {
  const { ada, ws, stored } = await signedIn();
  const response = await ada.send(`/api/v1/source-maps/${ws}/${ID.toUpperCase()}`, "PUT", map);
  expect([response.status, await response.json()]).toEqual([200, { debugId: ID, sources: 1 }]);
  expect([...stored.keys()]).toEqual([`source-maps/${ws}/${ID}.json`]);
  expect(JSON.parse([...stored.values()][0] as string)).toEqual({ version: 3, sources: ["src/cart.ts"], names: ["pay"], mappings: "AAAAA" });
});

test("a map in sections is stored, and each section loses its source code", async () => {
  const { ada, ws, stored } = await signedIn();
  const response = await ada.send(`/api/v1/source-maps/${ws}/${ID}`, "PUT", { version: 3, sections: [{ offset: { line: 2, column: 0 }, map }] });
  expect(await response.json()).toEqual({ debugId: ID, sources: 1 });
  expect([...stored.values()][0]).not.toContain("secret");
});

test("anything else is refused and not stored", async () => {
  const { ada, ws, stored } = await signedIn();
  const put = async (id: string, body: unknown) => (await ada.send(`/api/v1/source-maps/${ws}/${id}`, "PUT", body)).status;
  expect(await put("..%2F..%2Fsnapshots", map)).toBe(400);
  expect(await put(ID, { ...map, version: 2 })).toBe(400);
  expect(await put(ID, { version: 3, sources: [1], mappings: "" })).toBe(400);
  expect(await put(ID, { version: 3, sections: [{ offset: { line: -1, column: 0 }, map }] })).toBe(400);
  expect(await put(ID, { ...map, mappings: "A".repeat(15 * 1024 * 1024) })).toBe(413);
  expect(stored.size).toBe(0);
});

test("a key needs source_maps:write, in its own workspace", async () => {
  const { env, ada, ws, stored } = await signedIn();
  const bob = await testMember(env, app, { email: "bob@example.com", name: "Bob" });
  const upload = async (workspaceId: string, scopes: string[]) => {
    const { secret } = (await (await ada.send(`/api/v1/api-keys/${ws}`, "POST", { name: "ci", scopes })).json()) as { secret: string };
    const init = { method: "PUT", headers: { authorization: `Bearer ${secret}`, "content-type": "application/json" }, body: JSON.stringify(map) };
    return (await app.request(`https://logs.example.com/api/v1/source-maps/${workspaceId}/${ID}`, init, env, testCtx)).status;
  };
  expect(await upload(ws, ["markers:write"])).toBe(403);
  expect(await upload(bob.workspace.id, ["source_maps:write"])).toBe(403);
  expect(stored.size).toBe(0);
  expect(await upload(ws, ["source_maps:write"])).toBe(200);
});

test("without the bucket it says what to do", async () => {
  const { ada, ws } = await signedIn(false);
  const response = await ada.send(`/api/v1/source-maps/${ws}/${ID}`, "PUT", map);
  expect(response.status).toBe(503);
  expect(await response.text()).toContain("loglane deploy");
});
