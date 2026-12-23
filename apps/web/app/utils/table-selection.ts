import type { TableColumn } from "@nuxt/ui";
import { UCheckbox } from "#components";

// The checkbox column of a list with bulk actions. The header box selects the page's rows; a row's box must not
// open the row, which a click on the row does.
export function selectionColumn<T>(): TableColumn<T> {
  return {
    id: "select",
    enableHiding: false,
    enableSorting: false,
    meta: { class: { th: "w-px", td: "w-px" } },
    header: ({ table }) =>
      h(UCheckbox<boolean>, {
        modelValue: table.getIsSomePageRowsSelected() ? "indeterminate" : table.getIsAllPageRowsSelected(),
        "onUpdate:modelValue": (value: boolean | "indeterminate") => table.toggleAllPageRowsSelected(!!value),
        "aria-label": "Select all",
      }),
    cell: ({ row }) =>
      h(UCheckbox<boolean>, {
        modelValue: row.getIsSelected(),
        "onUpdate:modelValue": (value: boolean | "indeterminate") => row.toggleSelected(!!value),
        "aria-label": "Select row",
        onClick: (event: Event) => event.stopPropagation(),
      }),
  };
}
