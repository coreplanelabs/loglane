import { expect, test } from "bun:test";
import { join } from "node:path";
import { Glob } from "bun";

// Vue compiles `@click@click="…"` without a warning, as a listener for an event that never fires.
test("no template doubles an event name", async () => {
  const app = join(import.meta.dir, "..");
  const doubled: string[] = [];
  for await (const file of new Glob("**/*.vue").scan(app)) {
    const source = await Bun.file(join(app, file)).text();
    for (const [match] of source.matchAll(/\s@[\w.:-]+@[\w.:-]+=/g)) doubled.push(`${file}: ${match.trim()}`);
  }
  expect(doubled).toEqual([]);
});
