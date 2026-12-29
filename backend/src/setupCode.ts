import { createHash, randomInt, timingSafeEqual } from "node:crypto";
import type { FastifyRequest } from "fastify";
import { readSetupCode, SETUP_CODE_LENGTH, SETUP_LETTERS, showSetupCode } from "../../shared/setupCode.ts";
import { MOST, placesOf } from "./auth/limits.ts";
import type { Db } from "./db.ts";
import { LASTS, newToken } from "./http/cookies.ts";
import type { Clock, Parts } from "./parts.ts";

const hashOf = (text: string) => createHash("sha256").update(text).digest();

/** A new code in the form people read. The one before it ends. */
export function makeCode(db: Db): string {
  const code = Array.from({ length: SETUP_CODE_LENGTH }, () => SETUP_LETTERS[randomInt(SETUP_LETTERS.length)]).join("");
  db.prepare("INSERT INTO setupCode (id, hash) VALUES (1, ?) ON CONFLICT DO UPDATE SET hash = excluded.hash").run(hashOf(code));
  return showSetupCode(code);
}

export function isRightCode(db: Db, typed: string) {
  const hash = db.prepare<[], Buffer>("SELECT hash FROM setupCode").pluck().get();
  return hash !== undefined && timingSafeEqual(hash, hashOf(readSetupCode(typed)));
}

/** Notes a browser that typed the right code. Returns the token for its cookie. */
export function acceptBrowser({ db, clock }: Parts): string {
  const token = newToken();
  db.prepare("INSERT INTO setupBrowsers (tokenHash, acceptedAt) VALUES (?, ?)").run(hashOf(token), clock());
  return token;
}

/** Whether this browser typed the right code within the last day. */
export function codeAccepted({ db, cookies, clock }: Parts, request: FastifyRequest) {
  const token = cookies.read(request, "setup");
  if (token === null) return false;
  const acceptedAt = db.prepare<[Buffer], number>("SELECT acceptedAt FROM setupBrowsers WHERE tokenHash = ?").pluck().get(hashOf(token));
  // The clock can have been set back.
  return acceptedAt !== undefined && Math.abs(clock() - acceptedAt) < LASTS.setup;
}

/** Deletes the code and every browser that had it. */
export const forgetSetup = (db: Db) => void db.exec("DELETE FROM setupCode; DELETE FROM setupBrowsers");

/** So many wrong codes from one address, then it waits this long. */
export const TRIES = 5;
export const WAIT = 60_000;

/** Counts wrong codes for each address, in memory. Nobody waits for someone else. */
export function createTries(steady: Clock) {
  /** until: null while it may still try. */
  const kept = new Map<string, { wrong: number; until: number | null }>();
  const waitFor = (address: string) => Math.max(0, Math.ceil((kept.get(placesOf(address).one)?.until ?? -Infinity) - steady()));
  return {
    waitFor,
    wrong(address: string) {
      const { one } = placesOf(address);
      const before = kept.get(one);
      const wrong = (before?.until === null ? before.wrong : 0) + 1;
      kept.delete(one);
      kept.set(one, { wrong, until: wrong < TRIES ? null : steady() + WAIT });
      if (kept.size > MOST) kept.delete(kept.keys().next().value!);
    },
  };
}
