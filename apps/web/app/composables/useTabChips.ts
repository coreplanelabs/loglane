// Each preset tab keeps its own chips while the list stays open: leaving a tab remembers them, coming back
// restores them, and a tab not visited yet opens with none.
export function useTabChips<F extends string>(options: {
  tab: () => string;
  chips: () => Partial<Record<F, string>>;
  show: (tab: string, chips: Partial<Record<F, string>>) => void;
}) {
  const remembered = new Map<string, Partial<Record<F, string>>>();
  return function switchTab(next: string) {
    const current = options.tab();
    if (next === current) return;
    remembered.set(current, { ...options.chips() });
    options.show(next, remembered.get(next) ?? {});
  };
}
