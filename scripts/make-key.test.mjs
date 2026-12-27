import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";
import { expect, onTestFinished, test } from "vitest";
import { makeKey, withKey } from "./make-key.mjs";

const isKey = (key) => Buffer.from(key, "base64").length === 32 && Buffer.from(key, "base64").toString("base64") === key;

test.each([
  ["nothing", "", 1],
  ["another setting", "PORT=8080\n", 2],
  ["no line end", "PORT=8080", 2],
  ["Windows line ends", "PORT=8080\r\nHOST=\r\n", 3],
  ["an empty key", "PORT=8080\nSECRET_KEY=\nHOST=127.0.0.1\n", 3],
  ["an empty key with Windows line ends", "PORT=8080\r\nSECRET_KEY=\r\nHOST=127.0.0.1\r\n", 3],
  ["an empty key in quotes", 'export SECRET_KEY = ""\nPORT=8080\n', 2],
  ["a comment about it", "# SECRET_KEY= (none)\nPORT=8080\n", 3],
])("with %s in it one key is added on its own line", (_, text, lines) => {
  const next = withKey(text);
  const { SECRET_KEY, ...others } = parseEnv(next);
  expect(isKey(SECRET_KEY)).toBe(true);
  expect(others).toEqual(Object.fromEntries(Object.entries(parseEnv(text)).filter(([name]) => name !== "SECRET_KEY")));
  expect(next.trimEnd().split("\n")).toHaveLength(lines);
  expect(/[^\r]\n/.test(next)).toBe(!text.includes("\r\n"));
  expect(withKey(next)).toBe(next);
});

test("a key that is there stays, also a broken one", () => {
  const key = "SECRET_KEY";
  for (const line of [`${key}=x`, `${key} = 'x'`, `${key}=\n${key}=x`]) expect(withKey(`${line}\nPORT=1\n`)).toBe(`${line}\nPORT=1\n`);
});

test("the file is made or filled once, and only its user may read it", () => {
  const folder = mkdtempSync(join(tmpdir(), "specula-key-"));
  onTestFinished(() => rmSync(folder, { recursive: true, force: true }));
  const rights = (file) => (process.platform === "win32" ? "600" : (statSync(file).mode & 0o777).toString(8));
  const [made, there] = [join(folder, ".env"), join(folder, "there.env")];
  writeFileSync(there, "PORT=1\n", { mode: 0o644 });
  for (const file of [made, there]) {
    expect([makeKey(file), rights(file)]).toEqual([true, "600"]);
    const text = readFileSync(file, "utf8");
    expect([makeKey(file), readFileSync(file, "utf8")]).toEqual([false, text]);
  }
  expect(parseEnv(readFileSync(there, "utf8")).PORT).toBe("1");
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
