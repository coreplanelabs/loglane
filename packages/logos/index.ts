import { defineComponent, h, onServerPrefetch, type PropType, shallowRef, useId, watch } from "vue";
import { LOGO_NAMES, type LogoName } from "./names";
import { normalizeSvg, scopeSvgIds } from "./svg";

export { LOGO_NAMES, type LogoName } from "./names";
export { normalizeSvg, scopeSvgIds } from "./svg";

// Vite's `import.meta.glob`, typed here so the package does not depend on vite's client types.
type GlobImportMeta = ImportMeta & { glob<T>(pattern: string, options: { query: string; import: string }): Record<string, () => Promise<T>> };

const pascal = (value: string) =>
  value
    .toLowerCase()
    .replace(/[^a-zA-Z0-9]+(.)/g, (_, char: string) => char.toUpperCase())
    .replace(/^[a-z]/, (char) => char.toUpperCase());

// One lazy chunk per logo: a page loads only the logos it shows. Vite resolves the glob at build time,
// in the client and the server bundle alike.
const files = (import.meta as GlobImportMeta).glob<string>("./assets/logos/*.svg", { query: "?raw", import: "default" });

export const logoLoaders: Partial<Record<LogoName, () => Promise<string>>> = Object.fromEntries(
  Object.entries(files).map(([path, load]) => [pascal(path.slice(path.lastIndexOf("/") + 1, -4)), load]),
);

const names = new Set<string>(LOGO_NAMES);
export function isLogoName(name: string): name is LogoName {
  return names.has(name);
}

const loaded = new Map<string, string>();
const pending = new Map<string, Promise<string | null>>();

export function loadLogo(name: string): Promise<string | null> {
  const cached = loaded.get(name);
  if (cached !== undefined) return Promise.resolve(cached);
  const loader = isLogoName(name) ? logoLoaders[name] : undefined;
  if (!loader) return Promise.resolve(null);
  let request = pending.get(name);
  if (!request) {
    request = loader()
      .then((raw) => {
        const svg = normalizeSvg(raw);
        loaded.set(name, svg);
        return svg;
      })
      .catch(() => null)
      .finally(() => pending.delete(name));
    pending.set(name, request);
  }
  return request;
}

// `<Logo name="Postgresql" class="size-4" />`: an inline SVG that fills the box the class gives it.
// The markup is the repository's own SVG files, never user input, so v-html-style rendering is safe.
export const Logo = defineComponent({
  name: "Logo",
  props: {
    name: { type: String as PropType<LogoName | (string & {})>, required: true },
    title: { type: String, default: undefined },
  },
  setup(props) {
    const uid = `l${useId().replace(/[^a-zA-Z0-9-]/g, "")}`;
    const svg = shallowRef<string | null>(loaded.get(props.name) ?? null);

    async function load(name: string) {
      const markup = await loadLogo(name);
      if (name === props.name) svg.value = markup;
    }

    onServerPrefetch(() => load(props.name));
    watch(
      () => props.name,
      (name) => {
        svg.value = loaded.get(name) ?? null;
        if (svg.value === null && typeof window !== "undefined") void load(name);
      },
      { immediate: true },
    );

    return () =>
      h("span", {
        "data-logo": props.name,
        role: props.title ? "img" : undefined,
        "aria-label": props.title,
        "aria-hidden": props.title ? undefined : "true",
        class: "inline-block shrink-0 [&>svg]:block",
        // Undefined, not "", until the SVG loads: hydration then keeps the server-rendered SVG in place.
        innerHTML: svg.value ? scopeSvgIds(svg.value, uid) : undefined,
      });
  },
});

export default Logo;
