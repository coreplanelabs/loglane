// One vocabulary for a state rendered as a word (StatusText.vue): the label, a small mark, a colour class and
// the sentence the tooltip says.
export interface StatusMeta {
  label: string;
  hint: string;
  icon: string;
  class: string;
}

export const STATUS_TONE = {
  success: "text-(--ui-success)",
  warning: "text-(--ui-warning)",
  error: "text-(--ui-error)",
  info: "text-(--ui-info)",
  accent: "text-(--ui-secondary)",
  muted: "text-(--ui-text-muted)",
  dimmed: "text-(--ui-text-dimmed)",
} as const;
