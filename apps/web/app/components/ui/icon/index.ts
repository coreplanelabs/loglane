export { default as Icon } from "./Icon.vue";
// The same component under a name Nuxt does not own. In a render function Nuxt rewrites `h(Icon, …)` to
// @nuxt/icon's global <Icon> (which takes `name`, not `icon`), so cells built with h() use `IconGlyph`.
export { default as IconGlyph } from "./Icon.vue";

// What Nuxt UI's icon props take: an @nuxt/icon name. Kept as a function so the ported call sites read the same.
export type UiIcon = string;
export function uiIcon<Name extends string>(icon: Name): Name {
  return icon;
}
