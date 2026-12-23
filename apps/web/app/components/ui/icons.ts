// Icons in the console are @nuxt/icon spans (`.iconify`), not inline SVGs, so both get sized to the
// component, unless the icon sets its own size (size-* or w-*), which Nuxt UI always left alone.
// Written out in full because Tailwind only generates a class it can read as one literal token.
export const icon3 = "[&_.iconify:not([class*='size-']):not([class^='w-']):not([class*='_w-'])]:size-3 [&_svg:not([class*='size-']):not([class^='w-']):not([class*='_w-'])]:size-3";
export const icon4 = "[&_.iconify:not([class*='size-']):not([class^='w-']):not([class*='_w-'])]:size-4 [&_svg:not([class*='size-']):not([class^='w-']):not([class*='_w-'])]:size-4";
export const icon5 = "[&_.iconify:not([class*='size-']):not([class^='w-']):not([class*='_w-'])]:size-5 [&_svg:not([class*='size-']):not([class^='w-']):not([class*='_w-'])]:size-5";
