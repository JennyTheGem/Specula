// Adds a SECRET_KEY to .env when it has none. Never replaces one: what the old key locked would be lost.
// Usage: npm run make-key
import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";

/** The text of an .env with a key in it. The same text when it has one, also a broken one. */
export function withKey(text) {
  if (parseEnv(text).SECRET_KEY) return text;
  const line = `SECRET_KEY=${randomBytes(32).toString("base64")}`;
  const empty = /^[ \t]*(?:export[ \t]+)?SECRET_KEY[ \t]*=.*$/m;
  if (empty.test(text)) return text.replace(empty, () => line);
  const end = text.includes("\r\n") ? "\r\n" : "\n";
  return text + (text && !text.endsWith("\n") ? end : "") + line + end;
}

/** Whether it added one. */
export function makeKey(file) {
  const there = existsSync(file);
  // Before the key is in it. Means something on Linux only.
  if (there) chmodSync(file, 0o600);
  const text = there ? readFileSync(file, "utf8") : "";
  const next = withKey(text);
  if (next === text) return false;
  if (!parseEnv(next).SECRET_KEY) throw new Error(".env could not be read, add SECRET_KEY by hand");
  writeFileSync(file, next, { mode: 0o600 });
  return true;
}

if (import.meta.main) {
  if (makeKey(join(fileURLToPath(import.meta.url), "..", "..", ".env"))) console.log("Added a new SECRET_KEY to .env. Keep a copy of it.");
}
