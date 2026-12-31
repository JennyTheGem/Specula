import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";
import { expect, onTestFinished, test } from "vitest";
import { makeKeys, withKeys } from "./make-key.mjs";

const isKey = (key) => Buffer.from(key, "base64").length === 32 && Buffer.from(key, "base64").toString("base64") === key;

test.each([
  ["nothing", "", 2],
  ["another setting", "PORT=8080\n", 3],
  ["no line end", "PORT=8080", 3],
  ["Windows line ends", "PORT=8080\r\nHOST=\r\n", 4],
  ["an empty key", "PORT=8080\nSECRET_KEY=\nHOST=127.0.0.1\n", 4],
  ["both empty", "PORT=8080\nSECRET_KEY=\nBOT_SECRET=\nHOST=127.0.0.1\n", 4],
  ["both empty and Windows line ends", "PORT=8080\r\nBOT_SECRET=\r\nSECRET_KEY=\r\nHOST=127.0.0.1\r\n", 4],
  ["an empty key in quotes", 'export SECRET_KEY = ""\nPORT=8080\n', 3],
  ["a comment about both", "# SECRET_KEY= (none)\n# BOT_SECRET= (none)\nPORT=8080\n", 5],
])("with %s in it both keys are added, each on its own line", (_, text, lines) => {
  const next = withKeys(text);
  const { SECRET_KEY, BOT_SECRET, ...others } = parseEnv(next);
  expect([isKey(SECRET_KEY), isKey(BOT_SECRET), SECRET_KEY === BOT_SECRET]).toEqual([true, true, false]);
  expect(others).toEqual(Object.fromEntries(Object.entries(parseEnv(text)).filter(([name]) => !["SECRET_KEY", "BOT_SECRET"].includes(name))));
  expect(next.trimEnd().split("\n")).toHaveLength(lines);
  expect(/[^\r]\n/.test(next)).toBe(!text.includes("\r\n"));
  expect(withKeys(next)).toBe(next);
});

test("a key that is there stays, also a broken one", () => {
  for (const [key, other] of [["SECRET_KEY", "BOT_SECRET"], ["BOT_SECRET", "SECRET_KEY"]]) {
    for (const line of [`${key}=x`, `${key} = 'x'`, `${key}=\n${key}=x`]) {
      const next = withKeys(`${line}\nPORT=1\n`);
      expect(next.replace(/.+\n$/, "")).toBe(`${line}\nPORT=1\n`);
      expect(isKey(parseEnv(next)[other])).toBe(true);
    }
  }
});

test("the file is made or filled once, only its user may read it, and a byte order mark goes", () => {
  const folder = mkdtempSync(join(tmpdir(), "specula-key-"));
  onTestFinished(() => rmSync(folder, { recursive: true, force: true }));
  const rights = (file) => (process.platform === "win32" ? "600" : (statSync(file).mode & 0o777).toString(8));
  const [made, there] = [join(folder, ".env"), join(folder, "there.env")];
  writeFileSync(there, "\uFEFFPORT=1\n", { mode: 0o644 });
  for (const file of [made, there]) {
    expect([makeKeys(file), rights(file)]).toEqual([["SECRET_KEY", "BOT_SECRET"], "600"]);
    const text = readFileSync(file, "utf8");
    expect([makeKeys(file), readFileSync(file, "utf8")]).toEqual([[], text]);
  }
  expect(parseEnv(readFileSync(there, "utf8")).PORT).toBe("1");
});

test.each([
  ["behind a byte order mark", (text) => `\uFEFF${text}`],
  ["with a colon", (text) => text.replaceAll("=", ": ").replaceAll(": \n", "=\n")],
  ["with a colon and Windows line ends", (text) => text.replace("=", ":").replaceAll("\n", "\r\n")],
  ["in small letters", (text) => text.replace("SECRET_KEY", "secret_key").replace("BOT_SECRET", "bot_secret")],
  ["behind a no-break space", (text) => `\u00A0${text}`],
])("a key %s, as Compose takes it, stays and Node finds it too", (_, write) => {
  const folder = mkdtempSync(join(tmpdir(), "specula-key-"));
  onTestFinished(() => rmSync(folder, { recursive: true, force: true }));
  const file = join(folder, ".env");
  const text = withKeys("");
  writeFileSync(file, write(text));
  expect(makeKeys(file)).toEqual([]);
  const now = readFileSync(file, "utf8");
  expect([parseEnv(now), now.trimEnd().split("\n").length]).toEqual([parseEnv(text), 2]);
});

test("another file beside it stays as it is", () => {
  const folder = mkdtempSync(join(tmpdir(), "specula-key-"));
  onTestFinished(() => rmSync(folder, { recursive: true, force: true }));
  writeFileSync(join(folder, ".env"), "PORT=1\n");
  writeFileSync(join(folder, ".env.new"), "mine");
  expect(makeKeys(join(folder, ".env"))).toHaveLength(2);
  expect([readFileSync(join(folder, ".env.new"), "utf8"), readdirSync(folder)]).toEqual(["mine", [".env", ".env.new"]]);
});

/** In a process of its own, before the script imports it. The steps are Node's: it empties the file, then the disk is full. */
const FULL = `data:text/javascript,${encodeURIComponent(`import fs from "node:fs"; import { syncBuiltinESMExports } from "node:module";
fs.writeFileSync = (file) => { fs.closeSync(fs.openSync(file, "w")); throw new Error("ENOSPC"); }; syncBuiltinESMExports();`)}`;

test("a full disk, or a file that cannot be read right, loses nothing of it", () => {
  const folder = mkdtempSync(join(tmpdir(), "specula-key-"));
  onTestFinished(() => rmSync(folder, { recursive: true, force: true }));
  const file = join(folder, ".env");
  const run = `import { makeKeys } from ${JSON.stringify(new URL("make-key.mjs", import.meta.url).href)}; makeKeys(process.argv[1]);`;
  writeFileSync(file, "SECRET_KEY=<old>\n");
  const { status, stderr } = spawnSync(process.execPath, ["--import", FULL, "--input-type=module", "-e", run, file], { encoding: "utf8" });
  expect([status, stderr.includes("ENOSPC"), readFileSync(file, "utf8"), readdirSync(folder)]).toEqual([1, true, "SECRET_KEY=<old>\n", [".env"]]);

  const twice = "BOT_SECRET=<old>\nBOT_SECRET=\n";
  writeFileSync(file, twice);
  expect(() => makeKeys(file)).toThrow(/add BOT_SECRET by hand/);
  expect(readFileSync(file, "utf8")).toBe(twice);
});

test.skipIf(process.platform === "win32")("a linked .env stays a link", () => {
  const folder = mkdtempSync(join(tmpdir(), "specula-key-"));
  onTestFinished(() => rmSync(folder, { recursive: true, force: true }));
  const [real, link] = [join(folder, "real.env"), join(folder, ".env")];
  writeFileSync(real, "PORT=1\n");
  symlinkSync(real, link);
  expect([makeKeys(link).length, lstatSync(link).isSymbolicLink(), isKey(parseEnv(readFileSync(real, "utf8")).SECRET_KEY)]).toEqual([2, true, true]);
});

test("the command works in a folder that is reached through a link", () => {
  const folder = mkdtempSync(join(tmpdir(), "specula-key-"));
  onTestFinished(() => rmSync(folder, { recursive: true, force: true }));
  const [real, link] = [join(folder, "real"), join(folder, "link")];
  mkdirSync(join(real, "scripts"), { recursive: true });
  copyFileSync(fileURLToPath(new URL("make-key.mjs", import.meta.url)), join(real, "scripts", "make-key.mjs"));
  symlinkSync(real, link, "junction");
  expect(spawnSync(process.execPath, [join(link, "scripts", "make-key.mjs")]).status).toBe(0);
  expect(existsSync(join(real, ".env"))).toBe(true);
});
