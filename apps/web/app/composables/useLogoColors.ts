import { isLogoName, loadLogo } from "@loglane/logos";
import type { MaybeRefOrGetter } from "vue";
import { dominantColor } from "~/utils/dominant-color";

const SIZE = 48;
// By logo name, for the whole session; null is a logo in greys only, or one that could not be read.
const colors = shallowReactive(new Map<string, string | null>());

async function readColor(name: string): Promise<string | null> {
  const svg = await loadLogo(name);
  if (!svg) return null;
  // Some browsers draw nothing for an SVG image whose root has no size.
  const root = new DOMParser().parseFromString(svg, "image/svg+xml").documentElement;
  root.setAttribute("width", String(SIZE));
  root.setAttribute("height", String(SIZE));
  const image = new Image();
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(root))}`;
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = SIZE;
  canvas.height = SIZE;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return null;
  context.drawImage(image, 0, 0, SIZE, SIZE);
  return dominantColor(context.getImageData(0, 0, SIZE, SIZE).data);
}

// The main colour of each logo, read from its artwork once it loads. A mark in greys, or a plain icon, is
// drawn in the muted text colour, so that is its colour here too.
export function useLogoColors(names: MaybeRefOrGetter<readonly string[]>) {
  watch(
    () => toValue(names),
    (wanted) => {
      for (const name of new Set(wanted)) {
        if (colors.has(name) || !isLogoName(name)) continue;
        colors.set(name, null);
        void readColor(name)
          .catch(() => null)
          .then((color) => colors.set(name, color));
      }
    },
    { immediate: true },
  );
  return (name: string): string => colors.get(name) ?? "var(--ui-text-muted)";
}
