import type { VariantProps } from "class-variance-authority";
import { cva } from "class-variance-authority";
import { icon3, icon4, icon5 } from "../icons";

export { default as Badge } from "./Badge.vue";

// A badge is a label you read (a tag, a count, a method), so it is grey. The one exception is
// primary: a solid badge for the single thing on a screen the console is pointing the reader to,
// such as the recommended plan. A state is never a badge; it renders as a coloured word with a mark
// through the console's StatusText.
export const badgeVariants = cva("inline-flex items-center font-medium [&_.iconify]:shrink-0 [&_svg]:shrink-0", {
  variants: {
    variant: {
      secondary: "bg-secondary text-secondary-foreground",
      primary: "bg-primary text-primary-foreground",
    },
    size: {
      default: `gap-1 rounded-md px-2 py-1 text-xs ${icon4}`,
      sm: `gap-1 rounded-sm px-1.5 py-1 text-[10px]/3 ${icon3}`,
      lg: `gap-1.5 rounded-md px-2 py-1 text-sm ${icon5}`,
    },
  },
  defaultVariants: {
    variant: "secondary",
    size: "default",
  },
});

export type BadgeVariants = VariantProps<typeof badgeVariants>;
