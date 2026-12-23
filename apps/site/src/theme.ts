// The theme, shared by the header toggle and the footer switch. The head script in Base.astro applies it before first paint.
export const THEME_COLOR = { light: "#fcfcfd", dark: "#0e0e12" } as const;

export function storedTheme(): string | null {
  try {
    return localStorage.getItem("theme");
  } catch {
    return null;
  }
}

export function applyTheme() {
  const theme = storedTheme() ?? (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
  document.documentElement.classList.toggle("dark", theme === "dark");
  document.documentElement.style.colorScheme = theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", theme === "dark" ? THEME_COLOR.dark : THEME_COLOR.light);
}

// null follows the system again.
export function setTheme(theme: string | null) {
  try {
    if (theme) localStorage.setItem("theme", theme);
    else localStorage.removeItem("theme");
  } catch {}
  applyTheme();
  window.dispatchEvent(new Event("themechange"));
}
