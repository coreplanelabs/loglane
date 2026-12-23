import type { ClassValue } from "clsx";
import { clsx } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

// Without its own group, tailwind-merge reads shadow-hairline as a shadow colour and drops it next to one.
const twMerge = extendTailwindMerge<"shadow-hairline">({ extend: { classGroups: { "shadow-hairline": ["shadow-hairline"] } } });

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
