import { notBuilt } from "../notBuilt.ts";

export type ScryptSettings = { N: number; r: number; p: number };
/** OWASP's equal of N 2^17 with p 1, but with 32 MB a time. */
export const SCRYPT: ScryptSettings = { N: 2 ** 15, r: 8, p: 3 };

/** Which place in the queue: strangers share one, the other is for open sessions, known browsers and the setup. */
export type Place = "stranger" | "known";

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

/** Only tests give other settings. */
export function createPasswords(_settings: ScryptSettings = SCRYPT): Passwords {
  return { problem: notBuilt, hash: notBuilt, check: notBuilt, checkNothing: notBuilt, needsRehash: notBuilt };
}
