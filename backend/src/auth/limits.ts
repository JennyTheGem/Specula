import { notBuilt } from "../notBuilt.ts";
import type { Clock } from "../parts.ts";

/** Who tries a password. A sign in from a known browser counts for that browser only, one from an open session for that session only. */
export type Who = { address: string; name: string; knownBrowser: string | null } | { session: string };

/** How a try ended. wrong: stays counted. right: the password was right, but the sign in goes on. finished: signed in, which also clears the account's counter, or confirmed, which clears the session's. none: no try at all, such as a full queue or an error of scrypt. */
export type Outcome = "wrong" | "right" | "finished" | "none";

export type Try =
  /** Not let in: no done. In ms, never 0. */
  | { waitFor: number; done?: never }
  /** Let in and already counted as wrong. Call done once, in any case. over: that was the last wrong one, the session has to end. */
  | { waitFor: 0; done(outcome: Outcome): { over: boolean } };

export type Limits = {
  /** Lets a try in or not, and counts it in the same step. Call it before scrypt. */
  begin(who: Who): Try;
};

/** Counts in memory. steady is the monotonic clock. */
export function createLimits(_steady: Clock): Limits {
  return { begin: notBuilt };
}

/** An address in the one form that is compared and stored: IPv4 inside IPv6 as IPv4, without a zone. */
export function addressForm(_address: string): string {
  return notBuilt();
}
