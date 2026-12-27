import type { Theme } from "./accent";

/** Puts the mode on <html>. public/theme.js did it before the first paint, this goes on from there. */
export function showTheme(theme: Theme) {
  const root = document.documentElement;
  if (root.classList.contains("light") === (theme === "light")) return;
  // All at once: without this each control would fade in its own time.
  root.toggleAttribute("data-switching", true);
  root.classList.toggle("light", theme === "light");
  document.querySelector('meta[name="color-scheme"]')?.setAttribute("content", theme);
  void root.offsetHeight;
  root.removeAttribute("data-switching");
}
