// Adds what .env is missing of SECRET_KEY and BOT_SECRET. Never replaces one: what an old SECRET_KEY locked would be lost.
// Usage: npm run make-key
import { randomBytes } from "node:crypto";
import { chmodSync, chownSync, existsSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";

const NAMES = ["SECRET_KEY", "BOT_SECRET"];
const missing = (text) => NAMES.filter((name) => !parseEnv(text)[name]);

/** Compose also takes a byte order mark, "NAME: value" and on Windows small letters. Node does not: a key written that way would count as missing, and the new one would replace it. */
function readable(text) {
  const plain = text.replace(/^\uFEFF/, "");
  return missing(plain).reduce((now, name) => now.replace(new RegExp(`^[^\\S\\r\\n]*(export[ \\t]+)?${name}[^\\S\\r\\n]*[=:]`, "gim"), (_, word = "") => `${word}${name}=`), plain);
}

function withKey(text, name) {
  const line = `${name}=${randomBytes(32).toString("base64")}`;
  const empty = new RegExp(`^[ \\t]*(?:export[ \\t]+)?${name}[ \\t]*=.*$`, "m");
  if (empty.test(text)) return text.replace(empty, () => line);
  const end = text.includes("\r\n") ? "\r\n" : "\n";
  return text + (text && !text.endsWith("\n") ? end : "") + line + end;
}

/** The text of an .env with both in it. One that is there stays, also a broken one. */
export const withKeys = (text) => missing(text).reduce(withKey, text);

/** The names of those it added. */
export function makeKeys(file) {
  const there = existsSync(file);
  // Also when nothing is missing. Means something on Linux only.
  if (there) chmodSync(file, 0o600);
  const before = there ? readFileSync(file, "utf8") : "";
  const text = readable(before);
  const added = missing(text);
  if (added.length === 0 && text === before) return added;
  const next = withKeys(text);
  const failed = missing(next);
  if (failed.length > 0) throw new Error(`.env could not be read, add ${failed.join(" and ")} by hand`);
  // Beside it first: a full disk would leave an empty .env, and the old key would be lost.
  const target = there ? realpathSync(file) : file;
  const beside = `${target}.${randomBytes(6).toString("hex")}`;
  try {
    writeFileSync(beside, next, { mode: 0o600, flush: true, flag: "wx" });
    // Root would take the file from its owner.
    if (there && process.getuid?.() === 0) chownSync(beside, statSync(target).uid, statSync(target).gid);
    renameSync(beside, target);
  } catch (error) {
    rmSync(beside, { force: true });
    throw error;
  }
  return added;
}

if (import.meta.main) {
  const added = makeKeys(join(fileURLToPath(import.meta.url), "..", "..", ".env"));
  if (added.length > 0) console.log(`Added a new ${added.join(" and a new ")} to .env. Keep a copy of the file.`);
}
