import { EllipsisIcon } from "~/utils/icons";
// Every console table shares one row hover and selection surface, instant so the row, cells and fades
// never flash different colours. Ordinary cells stay transparent so row separators show. Pinned cells
// fade content scrolling under them: the right one inside its empty leading edge, the left one, too
// narrow beside its checkbox to fade over, on a strip just past its edge.
export const TABLE_UI = {
  root: "relative overflow-auto border-y border-(--ui-border)",
  base: "min-w-full overflow-clip",
  thead: "relative [&>tr]:after:absolute [&>tr]:after:inset-x-0 [&>tr]:after:bottom-0 [&>tr]:after:h-px [&>tr]:after:bg-(--ui-border) bg-(--ui-bg-header)",
  tbody: "divide-y divide-(--ui-border) [&>tr]:data-[selectable=true]:hover:bg-(--ui-bg-hover)",
  // UTable does not mark a clickable row role="button", so main.css does not reach it; the row sets the arrow itself.
  tr: "data-[selectable=true]:cursor-default data-[selected=true]:bg-(--ui-bg-hover)",
  th: "px-4 py-3.5 text-sm text-(--ui-text-muted) text-left font-semibold bg-(--ui-bg-header) data-[pinned=left]:after:absolute data-[pinned=left]:after:inset-y-0 data-[pinned=left]:after:left-full data-[pinned=left]:after:w-4 data-[pinned=left]:after:bg-gradient-to-r data-[pinned=left]:after:from-(--ui-bg-header) data-[pinned=left]:after:to-transparent data-[pinned=right]:bg-transparent! data-[pinned=right]:bg-gradient-to-r from-transparent to-40% to-(--ui-bg-header)",
  td: "px-4 py-3 text-sm text-(--ui-text) whitespace-nowrap data-[pinned=left]:bg-(--ui-bg) data-[pinned=left]:after:absolute data-[pinned=left]:after:inset-y-0 data-[pinned=left]:after:left-full data-[pinned=left]:after:w-4 data-[pinned=left]:after:bg-gradient-to-r data-[pinned=left]:after:from-(--ui-bg) data-[pinned=left]:after:to-transparent data-[pinned=right]:bg-transparent! data-[pinned=right]:bg-gradient-to-r from-transparent to-40% to-(--ui-bg) [tr[data-selectable=true]:hover>&]:bg-(--ui-bg-hover) [tr[data-selected=true]>&]:bg-(--ui-bg-hover) [tr[data-selectable=true]:hover>&]:to-(--ui-bg-hover) [tr[data-selected=true]>&]:to-(--ui-bg-hover) [tr[data-selectable=true]:hover>&]:after:from-(--ui-bg-hover) [tr[data-selected=true]>&]:after:from-(--ui-bg-hover)",
};

// One horizontal gutter for every band of a table page (12px, 24px from sm). Content with a visible
// edge (text, checkboxes, filled controls) sits on the gutter. A ghost control pads to the gutter minus
// its own inset so its glyph, not its invisible box, meets the edge: 10px for an sm labelled button
// (px-2.5), 6px for an icon-only button (p-1.5). Literal strings so Tailwind can see every class.
export const TABLE_GUTTER = {
  band: "px-3 sm:px-6",
  bandStart: "pl-3 sm:pl-6",
  iconGhostEnd: "pr-1.5 sm:pr-4.5",
  firstCell: "first:pl-3 sm:first:pl-6",
  lastIconCell: "last:pr-1.5 sm:last:pr-4.5",
} as const;

// A full-width list table: TABLE_UI with the band's gutter on its first and last cells, so the first column
// lines up with the toolbar and the page header, and the row actions' "..." with the toolbar's last icon.
// The usual `:ui` of a list page's UTable.
export const LIST_TABLE_UI = {
  ...TABLE_UI,
  th: `${TABLE_UI.th} ${TABLE_GUTTER.firstCell} ${TABLE_GUTTER.lastIconCell}`,
  td: `${TABLE_UI.td} ${TABLE_GUTTER.firstCell} ${TABLE_GUTTER.lastIconCell}`,
};

// A row's name stays a real link, for keyboard focus and modifier clicks.
export const ROW_NAME_LINK = "font-medium text-sm text-(--ui-text-highlighted) focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary";

export const ROW_ACTIONS_ICON = EllipsisIcon;

export const ROW_ACTIONS_BUTTON = {
  variant: "ghost",
  size: "icon",
  // The ghost hover matches a hovered row's colour, so the trigger steps one shade further.
  class: "ml-auto hover:bg-accented active:bg-accented data-[state=open]:bg-primary/10 data-[state=open]:text-primary",
  "aria-label": "Actions dropdown",
} as const;

// A row click behaves like the link it stands in for: a modifier click opens the target in a new tab.
export function rowLinkOptions(event: Event): { open: { target: "_blank" } } | undefined {
  const { metaKey, ctrlKey, shiftKey } = event as MouseEvent;
  return metaKey || ctrlKey || shiftKey ? { open: { target: "_blank" } } : undefined;
}

// A click on a link that a plain click turns into a side panel: cmd, ctrl, shift or alt, or the middle
// button, is left to the browser, which opens the link's page (in a new tab) as usual.
export function wantsNewTab(event: MouseEvent): boolean {
  return event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button === 1;
}
