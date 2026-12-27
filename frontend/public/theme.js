// Light mode before the first paint, if this browser picked it. The rest is in src/theme.ts.
try {
  if (JSON.parse(localStorage.getItem("specula-look")).theme === "light") {
    document.documentElement.classList.add("light");
    document.querySelector('meta[name="color-scheme"]').content = "light";
    document.querySelector('meta[name="theme-color"]').content = "#b4d1c3";
  }
} catch {
  // Nothing stored, or nothing usable: it stays dark.
}
