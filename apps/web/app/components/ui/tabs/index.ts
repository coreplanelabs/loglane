import type { VariantProps } from "class-variance-authority";
import type { ComputedRef, InjectionKey } from "vue";
import { cva } from "class-variance-authority";
import { icon4 } from "../icons";

export { default as Tabs } from "./Tabs.vue";
export { default as TabsContent } from "./TabsContent.vue";
export { default as TabsList } from "./TabsList.vue";
export { default as TabsTrigger } from "./TabsTrigger.vue";

// default is a track whose thumb slides to the chosen tab and sits lighter than the track in both modes, so it reads
// as raised: the page fill on a secondary track in light mode, the muted fill on it in dark mode. That
// track keeps tabs apart from a list's presets, which are buttons. primary is a track with a primary thumb: only the topology's view switch (Galaxy, Flow, Table) takes it. line is a
// primary underline, for switching between the sections of a page or a panel. A size is the whole control's height, as on Button (sm 28px, default 32px), so tabs sit level with the
// buttons beside them.
export const tabsListVariants = cva("relative inline-flex w-fit items-center", {
  variants: {
    variant: {
      default: "rounded-lg bg-secondary p-0.5",
      primary: "rounded-lg bg-secondary p-0.5",
      line: "",
    },
    size: {
      default: "",
      sm: "",
    },
  },
  defaultVariants: {
    variant: "default",
    size: "default",
  },
});

export const tabsTriggerVariants = cva(
  `relative inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-md font-medium transition-colors focus-visible:outline-3 disabled:cursor-not-allowed disabled:opacity-75 data-[state=inactive]:text-muted-foreground hover:data-[state=inactive]:not-disabled:text-foreground [&_.iconify]:pointer-events-none [&_.iconify]:shrink-0 [&_svg]:pointer-events-none [&_svg]:shrink-0 ${icon4}`,
  {
    variants: {
      variant: {
        default: "grow outline-ring/25 data-[state=active]:text-foreground",
        primary: "grow outline-primary/25 data-[state=active]:text-primary-foreground",
        line: "outline-primary/25 data-[state=active]:text-primary",
      },
      size: {
        default: "px-3 text-sm",
        sm: "px-2.5 text-xs",
      },
    },
    compoundVariants: [
      { variant: ["default", "primary"], size: "default", class: "h-7" },
      { variant: ["default", "primary"], size: "sm", class: "h-6 px-2" },
      { variant: "line", size: "default", class: "h-8" },
      { variant: "line", size: "sm", class: "h-7" },
    ],
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

export const tabsIndicatorVariants = cva(
  "absolute left-0 w-(--reka-tabs-indicator-size) translate-x-(--reka-tabs-indicator-position) transition-[translate,width] duration-200 ease-out motion-reduce:transition-none",
  {
    variants: {
      variant: {
        default: "inset-y-0.5 rounded-md bg-background shadow-hairline dark:bg-(--muted)",
        primary: "inset-y-0.5 rounded-md bg-primary shadow-xs",
        line: "bottom-0 h-px rounded-full bg-primary",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  },
);

export type TabsListVariants = VariantProps<typeof tabsListVariants>;

export interface TabsListContext {
  variant: NonNullable<TabsListVariants["variant"]>;
  size: NonNullable<TabsListVariants["size"]>;
}

export const tabsListContextKey: InjectionKey<ComputedRef<TabsListContext>> = Symbol("tabs-list");
