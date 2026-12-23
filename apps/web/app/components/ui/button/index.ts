import type { VariantProps } from "class-variance-authority";
import { cva } from "class-variance-authority";
import { icon4, icon5 } from "../icons";

export { default as Button } from "./Button.vue";

export const buttonVariants = cva(
  "inline-flex shrink-0 items-center whitespace-nowrap rounded-md font-medium transition-colors focus-visible:outline-3 disabled:cursor-not-allowed disabled:opacity-75 aria-disabled:cursor-not-allowed aria-disabled:opacity-75 [&_.iconify]:pointer-events-none [&_.iconify]:shrink-0 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&>[data-slot=spinner]+.iconify]:hidden [&>[data-slot=spinner]+svg]:hidden",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground outline-primary/25 hover:bg-primary/75 active:bg-primary/75 disabled:bg-primary aria-disabled:bg-primary",
        destructive:
          "bg-destructive/10 text-destructive outline-destructive/25 hover:bg-destructive/15 active:bg-destructive/15 disabled:bg-destructive/10 aria-disabled:bg-destructive/10",
        secondary:
          "bg-secondary text-secondary-foreground shadow-hairline outline-ring/25 hover:bg-accented/75 active:bg-accented/75 disabled:bg-secondary aria-disabled:bg-secondary",
        neutral: "bg-foreground text-background outline-ring/25 hover:bg-foreground/85 active:bg-foreground/85 disabled:bg-foreground aria-disabled:bg-foreground",
        ghost: "text-foreground outline-ring/25 hover:bg-accent active:bg-accent hover:disabled:bg-transparent hover:aria-disabled:bg-transparent",
        link: "text-muted-foreground outline-ring/25 hover:text-foreground active:text-foreground disabled:text-muted-foreground aria-disabled:text-muted-foreground",
      },
      size: {
        default: `gap-1.5 px-2.5 py-1.5 text-sm ${icon5}`,
        xs: `gap-1 px-2 py-1 text-xs ${icon4}`,
        sm: `gap-1.5 px-2.5 py-1.5 text-xs ${icon4}`,
        lg: `gap-2 px-3 py-2 text-sm ${icon5}`,
        icon: `p-1.5 ${icon5}`,
        "icon-xs": `p-1 ${icon4}`,
        "icon-sm": `p-1.5 ${icon4}`,
        "icon-lg": `p-2 ${icon5}`,
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

export type ButtonVariants = VariantProps<typeof buttonVariants>;
