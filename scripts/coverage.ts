// Adds up the coverage that each package's tests wrote (`bun run test:coverage`). A line counts as covered when any package's
// tests run it. Bun reports only the files that a test loads, so Vue components and files with no test at all are not counted.
import { appendFileSync } from "node:fs";
import { dirname, join, normalize } from "node:path";
import { Glob } from "bun";

const NOT_OURS = /\/generated\/|\.test\.|\/test\/|\/stub\.ts$/;
const root = join(import.meta.dir, "..");
const files = new Map<string, Map<number, boolean>>();

for (const report of new Glob("{apps,packages}/**/coverage/lcov.info").scanSync(root)) {
  if (report.includes("node_modules")) continue;
  let lines = new Map<number, boolean>();
  for (const row of (await Bun.file(join(root, report)).text()).split("\n")) {
    if (row.startsWith("SF:")) {
      const file = normalize(join(dirname(report), "..", row.slice(3)));
      lines = files.get(file) ?? new Map();
      if (!NOT_OURS.test(file)) files.set(file, lines);
    } else if (row.startsWith("DA:")) {
      const [line, hits] = row.slice(3).split(",").map(Number);
      lines.set(line, lines.get(line) || hits > 0);
    }
  }
}
if (!files.size) throw new Error("No coverage found. Run `bun run test:coverage` first.");

const totals = new Map<string, { covered: number; lines: number }>();
for (const [file, lines] of files) {
  for (const name of [file.split("/").slice(0, 2).join("/"), "All"]) {
    const total = totals.get(name) ?? { covered: 0, lines: 0 };
    total.covered += [...lines.values()].filter(Boolean).length;
    total.lines += lines.size;
    totals.set(name, total);
  }
}
const percent = ({ covered, lines }: { covered: number; lines: number }) => (Math.floor((covered / lines) * 1000) / 10).toFixed(1);
const rows = [...totals].sort(([a], [b]) => a.localeCompare(b)).map(([name, total]) => `| ${name} | ${percent(total)}% | ${total.covered} of ${total.lines} |`);
const table = ["| Package | Coverage | Lines |", "| --- | ---: | ---: |", ...rows].join("\n");
console.log(table);

const all = percent(totals.get("All") ?? { covered: 0, lines: 1 });
const color = Number(all) >= 90 ? "brightgreen" : Number(all) >= 80 ? "green" : Number(all) >= 70 ? "yellowgreen" : Number(all) >= 60 ? "yellow" : "red";
// The badge in the README, in the form that shields.io reads: https://shields.io/badges/endpoint-badge
const badge = JSON.stringify({ schemaVersion: 1, label: "coverage", message: `${all}%`, color });
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## Test coverage\n\n${table}\n`);
if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `badge=${badge}\n`);
