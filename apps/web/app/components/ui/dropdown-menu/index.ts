// The parts copy shadcn-vue's dropdown-menu, restyled to match Nuxt UI's UDropdownMenu, plus
// DropdownMenuFilter, the search box Reka UI gives a menu. Props are spelled out in each part instead
// of taken from reka-ui's types: the SFC compiler cannot resolve a type from another package without
// TypeScript registered, which the Bun test preload lacks.
export { default as DropdownMenu } from "./DropdownMenu.vue";
export { default as DropdownMenuCheckboxItem } from "./DropdownMenuCheckboxItem.vue";
export { default as DropdownMenuContent } from "./DropdownMenuContent.vue";
export { default as DropdownMenuFilter } from "./DropdownMenuFilter.vue";
export { default as DropdownMenuGroup } from "./DropdownMenuGroup.vue";
export { default as DropdownMenuItem } from "./DropdownMenuItem.vue";
export { default as DropdownMenuLabel } from "./DropdownMenuLabel.vue";
export { default as DropdownMenuRadioGroup } from "./DropdownMenuRadioGroup.vue";
export { default as DropdownMenuRadioItem } from "./DropdownMenuRadioItem.vue";
export { default as DropdownMenuSeparator } from "./DropdownMenuSeparator.vue";
export { default as DropdownMenuShortcut } from "./DropdownMenuShortcut.vue";
export { default as DropdownMenuSub } from "./DropdownMenuSub.vue";
export { default as DropdownMenuSubContent } from "./DropdownMenuSubContent.vue";
export { default as DropdownMenuSubTrigger } from "./DropdownMenuSubTrigger.vue";
export { default as DropdownMenuTrigger } from "./DropdownMenuTrigger.vue";
export { DropdownMenuPortal } from "reka-ui";

// An icon in an item that sets no size or colour of its own is drawn at 18px and dimmed until the item
// is highlighted, as UDropdownMenu draws an item's leading icon. Written out in full because Tailwind only
// generates a class it can read as one literal token.
export const menuItemClass = [
  "group relative flex w-full cursor-default select-none items-center gap-1.5 p-1.5 text-[13px] text-foreground outline-none transition-colors",
  "before:absolute before:inset-px before:z-[-1] before:rounded-md before:transition-colors",
  "data-highlighted:text-highlighted data-highlighted:before:bg-accent/50 data-[state=open]:text-highlighted data-[state=open]:before:bg-accent/50",
  "dark:data-highlighted:before:bg-accented/75 dark:data-[state=open]:before:bg-accented/75",
  "data-disabled:cursor-not-allowed data-disabled:opacity-75 [&_.iconify]:shrink-0 [&_svg]:shrink-0",
  "[&_.iconify:not([class*='size-']):not([class^='w-']):not([class*='_w-'])]:size-[18px] [&_svg:not([class*='size-']):not([class^='w-']):not([class*='_w-'])]:size-[18px]",
  "[&_.iconify:not([class*='text-'])]:text-dimmed [&_.iconify:not([class*='text-'])]:transition-colors",
  "data-highlighted:[&_.iconify:not([class*='text-'])]:text-foreground data-[state=open]:[&_.iconify:not([class*='text-'])]:text-foreground",
].join(" ");

// The outlined box is a shell around its own scroll area, which sits inside the 1px outline and follows
// its corners (6px less the line): the outline is an inset shadow, which anything inside would paint over.
export const menuContentClass =
  "isolate z-50 flex max-h-(--reka-dropdown-menu-content-available-height) min-w-32 flex-col overflow-hidden rounded-md bg-popover p-px text-popover-foreground shadow-hairline shadow-lg origin-(--reka-dropdown-menu-content-transform-origin) data-[state=open]:animate-[scale-in_100ms_var(--ease-out)] data-[state=closed]:animate-[scale-out_100ms_var(--ease-out)]";
export const menuViewportClass = "flex min-h-0 flex-1 flex-col overflow-y-auto overflow-x-hidden scroll-py-1 rounded-[5px] p-[3px]";
