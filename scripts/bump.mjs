// Raises the version of what changed, and the project's version by the same step.
// npm run bump -- patch fe        npm run bump -- minor be bot
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const PARTS = { fe: "frontend", be: "backend", bot: "bot" };
const LEVELS = ["major", "minor", "patch"];

export function raise(version, level) {
  const numbers = version.split(".").map(Number);
  const at = LEVELS.indexOf(level);
  if (at < 0 || numbers.length !== 3 || !numbers.every(Number.isInteger)) throw new Error(`Cannot raise ${version} by ${level}`);
  return numbers.map((n, i) => (i < at ? n : i === at ? n + 1 : 0)).join(".");
}

function bump(level, names) {
  const wrong = names.filter((name) => !Object.hasOwn(PARTS, name));
  if (!LEVELS.includes(level) || !names.length || wrong.length) throw new Error(`Use: npm run bump -- ${LEVELS.join("|")} ${Object.keys(PARTS).join("|")} ...`);
  const read = (path) => JSON.parse(readFileSync(path, "utf8"));
  const write = (path, data) => writeFileSync(path, `${JSON.stringify(data, null, 2)}\n`);
  const lock = read("package-lock.json");
  for (const folder of ["", ...new Set(names.map((name) => PARTS[name]))]) {
    const path = folder ? `${folder}/package.json` : "package.json";
    const pack = read(path);
    pack.version = raise(pack.version, level);
    write(path, pack);
    lock.packages[folder].version = pack.version;
    if (!folder) lock.version = pack.version;
    console.log(`${folder || "project"} ${pack.version}`);
  }
  write("package-lock.json", lock);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [level, ...names] = process.argv.slice(2);
  try {
    bump(level, names);
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
