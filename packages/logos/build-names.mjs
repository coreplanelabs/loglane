// Regenerates names.ts from the SVGs in assets/logos. Run after adding or removing a logo: `bun build-names.mjs`.
import { readdirSync, writeFileSync } from "node:fs";

const pascal = (value) =>
  value
    .toLowerCase()
    .replace(/[^a-zA-Z0-9]+(.)/g, (_, char) => char.toUpperCase())
    .replace(/^[a-z]/, (char) => char.toUpperCase());

const names = readdirSync(new URL("./assets/logos", import.meta.url))
  .filter((file) => file.endsWith(".svg"))
  .map((file) => file.slice(0, -4))
  .sort();

const body = names.map((name) => `  "${pascal(name)}",`).join("\n");
writeFileSync(
  new URL("./names.ts", import.meta.url),
  `// Generated from assets/logos by build-names.mjs: one name per SVG, the PascalCase of its file name.\nexport const LOGO_NAMES = [\n${body}\n] as const;\n\nexport type LogoName = (typeof LOGO_NAMES)[number];\n`,
);
