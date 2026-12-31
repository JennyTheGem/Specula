import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { expect, onTestFinished, test } from "vitest";
import { problems } from "./check-build.mjs";

const CLEAN = { "index.html": "<title>Specula</title>", "assets/app.js": "real()" };

function built(files) {
  const dist = mkdtempSync(join(tmpdir(), "specula-build-"));
  onTestFinished(() => rmSync(dist, { recursive: true, force: true }));
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dist, name)), { recursive: true });
    writeFileSync(join(dist, name), text);
  }
  return dist;
}

test("a clean build passes", () => expect(problems(built(CLEAN))).toEqual([]));

test.each(["specula-sample-session", "K7QM-3XWP", "sample-map.html", "data-dev-tools", "devGroup__buttons"])("%s in any file is found, with the file", (mark) => {
  const found = problems(built({ ...CLEAN, "assets/deep/other.js": `a("é ${mark}")` }));
  expect(found).toEqual([expect.stringContaining(`${join("assets", "deep", "other.js")}: `)]);
  expect(found[0]).toContain(mark);
});

test("the map is found by its name too", () => expect(problems(built({ ...CLEAN, "sample-map.html": "" }))).toHaveLength(1));

test("no build, an empty one and one without its page fail", () => {
  for (const dist of [join(built({}), "gone"), built({}), built({ "theme.js": "" })]) expect(problems(dist)).toEqual(["There is no build: index.html is missing."]);
});

test("a mark that left the source fails, with its file", () => {
  const source = (gone) => (file) => readFileSync(new URL(`../frontend/${file}`, import.meta.url), "utf8").replaceAll(gone, "x");
  for (const [mark, file] of [["SESSION_KEY", "src/api/sample.ts"], ["SAMPLE_SETUP_CODE", "src/api/sampleSetup.ts"], ["sample-map.html", "src/api/sample.ts"], ["data-dev-tools", "src/dev/DevParts.tsx"], ["devGroup__buttons", "src/dev/DevTools.tsx"]]) {
    expect(problems(built(CLEAN), source(mark))).toEqual([expect.stringContaining(`${file}: `)]);
  }
});
