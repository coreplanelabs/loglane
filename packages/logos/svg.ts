// Pure string helpers for the logo SVGs, kept apart from the component so they can be tested without Vue or Vite.

function stripComments(svg: string): string {
  let out = "";
  let at = 0;
  for (;;) {
    const open = svg.indexOf("<!--", at);
    const close = open === -1 ? -1 : svg.indexOf("-->", open + 4);
    if (close === -1) return out + svg.slice(at);
    out += svg.slice(at, open);
    at = close + 3;
  }
}

// A logo fills the box its caller sizes: the artwork's own width and height go, its viewBox stays. The size-full
// class also opts it out of the icon sizing of a button, tab or badge, which would make it overflow that box.
export function normalizeSvg(svg: string): string {
  const start = svg.indexOf("<svg");
  if (start === -1) return "";
  const body = stripComments(svg.slice(start));
  return body.replace(/^<svg\b([^>]*)>/, (_, attrs: string) => {
    const kept = attrs.replace(/\s(width|height)="[^"]*"/g, "");
    return `<svg${kept} width="100%" height="100%" class="size-full" aria-hidden="true" focusable="false">`;
  });
}

// Each rendered copy of a logo needs its own definition IDs. A url(#id) reference resolves to the first
// element with that ID in the document, and when that copy is hidden the browser paints none of its
// gradients, masks or clip paths in any later copy.
export function scopeSvgIds(svg: string, prefix: string): string {
  const ids = new Set([...svg.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1] as string));
  if (ids.size === 0) return svg;
  const scoped = (id: string) => (ids.has(id) ? `${prefix}-${id}` : id);
  return svg
    .replace(/\sid="([^"]+)"/g, (_, id: string) => ` id="${scoped(id)}"`)
    .replace(/url\(#([^)]+)\)/g, (_, id: string) => `url(#${scoped(id)})`)
    .replace(/(\s(?:xlink:)?href)="#([^"]+)"/g, (_, attr: string, id: string) => `${attr}="#${scoped(id)}"`);
}
