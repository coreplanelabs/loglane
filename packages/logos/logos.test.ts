import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { LOGO_NAMES } from "./names";
import { normalizeSvg, scopeSvgIds } from "./svg";

const dir = new URL("./assets/logos/", import.meta.url);
const files = readdirSync(dir).filter((file) => file.endsWith(".svg"));

test("every SVG has a name and every name has an SVG", () => {
  expect(files.length).toBe(LOGO_NAMES.length);
});

test("every logo normalizes to a sized-by-caller svg", () => {
  for (const file of files) {
    const svg = normalizeSvg(readFileSync(new URL(file, dir), "utf8"));
    expect(svg.startsWith("<svg")).toBe(true);
    expect(svg).toMatch(/^<svg[^>]*width="100%" height="100%" class="size-full"/);
    expect(svg.slice(0, svg.indexOf(">")).match(/\swidth=/g)?.length).toBe(1);
  }
});

test("scopes definition ids and their references", () => {
  const svg = '<svg><defs><clipPath id="a"><rect/></clipPath></defs><g clip-path="url(#a)"><use href="#a"/><use xlink:href="#b"/></g></svg>';
  expect(scopeSvgIds(svg, "x1")).toBe('<svg><defs><clipPath id="x1-a"><rect/></clipPath></defs><g clip-path="url(#x1-a)"><use href="#x1-a"/><use xlink:href="#b"/></g></svg>');
});

test("comments are removed", () => {
  expect(normalizeSvg("<!-- a --><svg><!-- b --><g/><!----><!-- c\n --></svg>")).toEndWith('focusable="false"><g/></svg>');
});
