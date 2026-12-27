import { randomBytes, scrypt, timingSafeEqual, type ScryptOptions } from "node:crypto";
import { readFileSync } from "node:fs";
import { promisify } from "node:util";
import { isPassword } from "../../../shared/access.ts";
import { Refusal } from "../http/errors.ts";

export type ScryptSettings = { N: number; r: number; p: number };
/** OWASP's equal of N 2^17 with p 1, but with 32 MB a time. */
export const SCRYPT: ScryptSettings = { N: 2 ** 15, r: 8, p: 3 };

/** Which place in the queue: strangers share one, the other is for open sessions, known browsers and the setup. */
export type Place = "stranger" | "known";
/** How many may wait for each place. */
export const QUEUE = 10;

export type Passwords = {
  /** The code of what is wrong with a new password, or null. */
  problem(password: unknown, name: string): "invalid" | "tooCommon" | null;
  /** The hash with its settings, for accounts.hash. This and the next two throw Refusal("busy") when the queue is full or scrypt fails. */
  hash(password: string, place: Place): Promise<string>;
  check(password: string, hash: string, place: Place): Promise<boolean>;
  /** The same work as check, for a name that does not exist. */
  checkNothing(password: string, place: Place): Promise<false>;
  /** Whether it was made with other settings than today's. */
  needsRehash(hash: string): boolean;
};

/** What scrypt gets. A letter such as ä can be typed as one character or as two, both have to be the same password. */
const bytesOf = (password: string) => Buffer.from(password.normalize("NFC"));
export const samePassword = (one: string, other: string) => bytesOf(one).equals(bytesOf(other));

const COMMON = new Set(readFileSync(new URL("common.txt", import.meta.url), "utf8").split(/\r?\n/).filter((line) => line && !line.startsWith("#")));

function problem(password: unknown, name: string) {
  if (typeof password !== "string" || !isPassword(password, name)) return "invalid";
  const text = password.normalize("NFC").toLowerCase();
  const rest = text.replaceAll(name.toLowerCase(), "");
  return COMMON.has(text) || (rest !== text && /^\d*$/.test(rest)) ? "tooCommon" : null;
}

const derive = promisify<Buffer, Buffer, number, ScryptOptions, Buffer>(scrypt);

/** The parts of a stored hash. Null when it is none, or when its settings would cost far more than ours. */
function parse(stored: string) {
  const [, n, r, p, salt, key] = /^scrypt\$(\d{1,6})\$(\d{1,2})\$(\d{1,2})\$([\w-]{22})\$([\w-]{43})$/.exec(stored) ?? [];
  const settings = { N: Number(n), r: Number(r), p: Number(p) };
  if (!key || settings.N * settings.r * settings.p > 2 ** 20) return null;
  return { settings, salt: Buffer.from(salt, "base64url"), key: Buffer.from(key, "base64url") };
}

/** Runs one after the other, and refuses when too many wait. */
function oneAtATime() {
  let last: Promise<unknown> = Promise.resolve();
  let inside = 0;
  return async <T>(work: () => Promise<T>) => {
    if (inside > QUEUE) throw new Refusal("busy");
    inside++;
    const turn = last.then(work);
    last = turn.catch(() => {});
    try {
      return await turn;
    } catch (error) {
      // Else nobody learns why every sign in is busy.
      process.emitWarning(error as Error);
      throw new Refusal("busy");
    } finally {
      inside--;
    }
  };
}

/** Only tests give other settings. */
export function createPasswords(settings: ScryptSettings = SCRYPT): Passwords {
  const places = { stranger: oneAtATime(), known: oneAtATime() };
  const run = (password: string, salt: Buffer, { N, r, p }: ScryptSettings, place: Place) =>
    // Node refuses these settings with its own maxmem.
    places[place](() => derive(bytesOf(password), salt, 32, { N, r, p, maxmem: 256 * N * r }));

  const checkNothing = async (password: string, place: Place): Promise<false> => {
    await run(password, randomBytes(16), settings, place);
    return false;
  };
  return {
    problem,
    async hash(password, place) {
      const salt = randomBytes(16);
      const key = await run(password, salt, settings, place);
      return ["scrypt", settings.N, settings.r, settings.p, salt.toString("base64url"), key.toString("base64url")].join("$");
    },
    async check(password, hash, place) {
      const stored = parse(hash);
      if (!stored) return checkNothing(password, place);
      return timingSafeEqual(await run(password, stored.salt, stored.settings, place), stored.key);
    },
    checkNothing,
    needsRehash(hash) {
      const stored = parse(hash)?.settings;
      return !stored || stored.N !== settings.N || stored.r !== settings.r || stored.p !== settings.p;
    },
  };
}
