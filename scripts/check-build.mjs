// Fails when the built frontend has something of the sample data in it, which takes any password. Runs at the end of its build.
// Usage: node scripts/check-build.mjs
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const frontend = fileURLToPath(new URL("../frontend", import.meta.url));

// Strings, so they are still there after minifying. Each one is read from where the source has it.
const MARKS = [
  ["the session of the sample", "src/api/sample.ts", /SESSION_KEY = "([^"]+)"/],
  ["the setup code of the sample", "src/api/sampleSetup.ts", /SAMPLE_SETUP_CODE = "([^"]+)"/],
  ["the map of the sample", "src/api/sample.ts", /`\/(sample-map\.html)\?/],
  ["the button of the dev tools", "src/dev/DevParts.tsx", /(data-dev-tools)/],
  ["the panel of the dev tools", "src/dev/DevTools.tsx", /className="(devGroup__buttons)"/],
];

/** What is wrong with a build, one line each. */
export function problems(dist, source = (file) => readFileSync(join(frontend, file), "utf8")) {
  const found = [];
  const marks = [];
  for (const [what, file, pattern] of MARKS) {
    const mark = pattern.exec(source(file))?.[1];
    if (mark) marks.push([what, mark]);
    else found.push(`${file}: ${what} is not there any more, so nothing looks for it. Correct MARKS in scripts/check-build.mjs.`);
  }

  let files = [];
  try {
    files = readdirSync(dist, { recursive: true, withFileTypes: true }).filter((entry) => !entry.isDirectory()).map((entry) => join(entry.parentPath, entry.name));
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  if (!files.includes(join(dist, "index.html"))) found.push("There is no build: index.html is missing.");
  for (const file of files) {
    const name = relative(dist, file);
    const text = `${name}\n${readFileSync(file, "latin1")}`;
    for (const [what, mark] of marks) if (text.includes(mark)) found.push(`${name}: ${what} (${mark})`);
  }
  return found;
}

if (import.meta.main) {
  const found = problems(join(frontend, "dist"));
  if (found.length) {
    console.error(`check-build: this build may not be used\n${found.map((line) => `  ${line}`).join("\n")}`);
    process.exitCode = 1;
  } else console.log("check-build: ok");
}
