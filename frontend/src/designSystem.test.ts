/// <reference types="node" />
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

// docs/design-system.md: our CSS sets type through tokens. BeyondUI's copied files are its own.
const root = import.meta.dirname;

function cssFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = join(dir, e.name);
    if (e.isDirectory()) return e.name === "components" && dir === root ? [] : cssFiles(path);
    return e.name.endsWith(".css") ? [path] : [];
  });
}

// A value is fine when it is a token, inherited or a plain reset; a font size may also be relative to its parent.
const allowed = /^(var\(--[\w-]+\)|inherit|normal|0)$/;
const allowedFor: Record<string, RegExp> = { "font-size": /^[\d.]+(em|%)$/, "line-height": /^1$/ };
// Anywhere in a rule, also the font shorthand; custom properties (--md-line-height) are token definitions.
const props = /(?<![\w-])(font-size|font-weight|letter-spacing|line-height|font)\s*:\s*([^;}]+)/g;

function rawTypeValues(css: string): string[] {
  // Comments do not count, nor does @font-face: it says which weights a file holds.
  const code = css.replace(/\/\*[\s\S]*?\*\/|@font-face\s*\{[^}]*\}/g, (c) => c.replace(/[^\n]/g, " "));
  return [...code.matchAll(props)].flatMap((m) => {
    const value = m[2].trim().replace(/\s*!important$/, "");
    if (allowed.test(value) || allowedFor[m[1]]?.test(value)) return [];
    return [`${code.slice(0, m.index).split("\n").length}: ${m[0].trim()}`];
  });
}

describe("design system", () => {
  it("flags raw type values and passes tokens", () => {
    const css = [
      "/* font-size: 2rem; */ @font-face { font-weight: 100 900; }",
      "a {",
      "  font-size: 0.9rem;",
      "  font-weight: var(--weight-heading) !important;",
      "  line-height: 1.75;",
      "  --md-line-height: 1.6;",
      "  font: inherit;",
      "  font-size: 0.92em;",
      "}",
      "b { letter-spacing: 0.02em; font-weight: 700 }",
      "i { font: 600 1rem/1.2 var(--font-sans); }",
    ].join("\n");
    expect(rawTypeValues(css)).toEqual([
      "3: font-size: 0.9rem",
      "5: line-height: 1.75",
      "10: letter-spacing: 0.02em",
      "10: font-weight: 700",
      "11: font: 600 1rem/1.2 var(--font-sans)",
    ]);
  });

  it("the text of a stranger draws nothing outside its own lines", () => {
    // Stacked accents reach over the whole page.
    for (const [file, rule] of [["app.css", ".requestNote__all"], ["screens/player.css", ".playerMarks__said"]]) {
      const css = readFileSync(join(root, file), "utf8");
      expect(css.slice(css.indexOf(`\n${rule} {`)).split("}")[0]).toContain("overflow: clip;");
    }
  });

  it("our CSS uses type tokens only", () => {
    const files = cssFiles(root);
    expect(files.length).toBeGreaterThan(0);
    const found = files.flatMap((file) => rawTypeValues(readFileSync(file, "utf8")).map((l) => `${relative(root, file)}:${l}`));
    expect(found).toEqual([]);
  });
});
