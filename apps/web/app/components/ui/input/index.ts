import type { VariantProps } from "class-variance-authority";
import { cva } from "class-variance-authority";

// Copied from shadcn-vue's input. The default field is the combobox field's box: a hairline that darkens on
// hover and focus, over the page colour. `ghost` drops the box and its padding, for text edited in place,
// such as a title, where the field reads as the text it holds.
export { default as Input } from "./Input.vue";

export const inputVariants = cva(
  "w-full min-w-0 bg-transparent text-foreground outline-none transition-[box-shadow] placeholder:text-dimmed selection:bg-primary/20 disabled:cursor-not-allowed disabled:opacity-75",
  {
    variants: {
      variant: {
        default:
          "rounded-lg bg-background shadow-hairline shadow-xs [--pl-shadow-border:inset_0_0_0_1px_var(--border)] hover:[--pl-shadow-border:inset_0_0_0_1px_var(--input)] focus-visible:[--pl-shadow-border:inset_0_0_0_1px_var(--input)] focus-visible:ring-3 focus-visible:ring-foreground/6",
        ghost: "",
      },
      size: {
        default: "h-9 px-3 text-sm",
        sm: "h-8 px-2.5 text-xs",
        lg: "h-10 px-3 text-base",
      },
    },
    compoundVariants: [{ variant: "ghost", class: "h-auto px-0" }],
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

export type InputVariants = VariantProps<typeof inputVariants>;
