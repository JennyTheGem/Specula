import type { Db } from "./db.ts";
import { notBuilt } from "./notBuilt.ts";

/** Locks what is stored encrypted. The purpose, such as "botToken", is part of the lock: what was sealed for one does not open for another. */
export type SecretBox = {
  seal(text: string, purpose: string): Buffer;
  /** Throws when it was changed, belongs to another purpose or another key. */
  open(sealed: Buffer, purpose: string): string;
};

/** Checks the key against the database. Throws a StartError when it is missing or wrong. */
export function openSecretBox(_db: Db, _key: string): SecretBox {
  return { seal: notBuilt, open: notBuilt };
}
