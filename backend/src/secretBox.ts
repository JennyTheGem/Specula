import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { isInDocker, StartError } from "./config.ts";
import type { Db } from "./db.ts";

/** Locks what is stored encrypted. The purpose, such as "botToken", is part of the lock: what was sealed for one does not open for another. */
export type SecretBox = {
  seal(text: string, purpose: string): Buffer;
  /** Throws when it was changed, belongs to another purpose or another key. */
  open(sealed: Buffer, purpose: string): string;
};

const NONCE = 12;
const TAG = 16;

/** The 32 bytes of a key, or a StartError with this advice behind it. */
export function keyFrom(typed: string, advice: string, name = "SECRET_KEY") {
  const key = Buffer.from(typed, "base64");
  // Node reads broken base64 too, so it has to give the same text again.
  if (key.length === 32 && key.toString("base64") === typed) return key;
  throw new StartError(`${name} is ${typed ? "not 32 bytes in base64" : "missing"}: ${advice}`);
}

/** Nonce, tag, then the locked text. */
export function createSecretBox(key: Buffer): SecretBox {
  return {
    seal(text, purpose) {
      const nonce = randomBytes(NONCE);
      const cipher = createCipheriv("aes-256-gcm", key, nonce).setAAD(Buffer.from(purpose));
      const locked = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
      return Buffer.concat([nonce, cipher.getAuthTag(), locked]);
    },
    open(sealed, purpose) {
      const decipher = createDecipheriv("aes-256-gcm", key, sealed.subarray(0, NONCE), { authTagLength: TAG }).setAAD(Buffer.from(purpose));
      decipher.setAuthTag(sealed.subarray(NONCE, NONCE + TAG));
      return Buffer.concat([decipher.update(sealed.subarray(NONCE + TAG)), decipher.final()]).toString("utf8");
    },
  };
}

/** Locks a text and keeps it under its purpose, in place of the one before. Gives back what was stored. */
export function storeSecret(db: Db, box: SecretBox, purpose: string, text: string): Buffer {
  const sealed = box.seal(text, purpose);
  db.prepare("INSERT INTO secrets (purpose, sealed) VALUES (?, ?) ON CONFLICT DO UPDATE SET sealed = excluded.sealed").run(purpose, sealed);
  return sealed;
}

/** A known text that shows a wrong key, also when nothing else is stored. */
const CHECK = "check";
/** Whether this key locked the database. Null: none has yet. */
export function fits(db: Db, box: SecretBox) {
  const sealed = db.prepare<[string], Buffer>("SELECT sealed FROM secrets WHERE purpose = ?").pluck().get(CHECK);
  if (!sealed) return null;
  try {
    box.open(sealed, CHECK);
    return true;
  } catch {
    return false;
  }
}
export const lockWith = (db: Db, box: SecretBox) => void db.prepare("INSERT INTO secrets (purpose, sealed) VALUES (?, ?)").run(CHECK, box.seal("specula", CHECK));

const waysOut = (inDocker: boolean) =>
  inDocker
    ? 'put the old .env back, or run "docker compose stop backend" and then "docker compose run --rm backend npm run forget-secrets" to go on without the stored tokens. After that "npm run docker" starts Specula again.'
    : 'put the old .env back, or run "npm run make-key" when it has none and then "npm run forget-secrets" to go on without the stored tokens.';

/** Checks the key against the database. Throws a StartError when it is missing or wrong. Tests say where it runs. */
export function openSecretBox(db: Db, typed: string, inDocker = isInDocker()): SecretBox {
  const box = createSecretBox(keyFrom(typed, waysOut(inDocker)));
  const fit = fits(db, box);
  if (fit === false) throw new StartError(`SECRET_KEY is not the one this database was locked with: ${waysOut(inDocker)}`);
  if (fit === null) lockWith(db, box);
  return box;
}
