import type { Db } from "../db.ts";
import { notBuilt } from "../notBuilt.ts";
import type { Clock } from "../parts.ts";

/** A row of the table without its hash. The id is public, it opens nothing. Times in ms since 1970. */
export type SessionRow = {
  id: string;
  account: string;
  signedInAt: number;
  usedAt: number;
  confirmedAt: number;
  address: string;
  browser: string | null;
  system: string | null;
};
/** Where a sign in comes from. */
export type From = { address: string; userAgent: string };

/** Which sessions end: one, or all of an account but one. */
export type Ending = { id: string } | { account: string; except?: string };

/** What works only inside change. */
export type Changing = {
  /** Makes a session and its token for the cookie, and ends the oldest one over the limit. */
  open(account: string, from: From): { id: string; token: string };
  /** The one way a session ends. */
  end(which: Ending): void;
  /** The password was typed now. */
  confirm(id: string): void;
  /** Notes a finished sign in for this browser. Returns the token for its cookie, a new one when it had none. */
  remember(account: string, token: string | null): string;
  /** Forgets the known browsers of an account, but not the one with this token. */
  forget(account: string, exceptToken?: string | null): void;
};

export type Sessions = {
  /** The session of a token, null when there is none or it is over. */
  read(token: string | null): SessionRow | null;
  /** The same by its public id, for reading it again. */
  byId(id: string): SessionRow | null;
  /** Newest use first. */
  list(account: string): SessionRow[];
  /** Notes that it is used now, at most once a minute. An open stream calls it too. */
  use(id: string): void;
  /** How many ms dangerous actions still work without the password. */
  confirmedFor(session: SessionRow): number;
  /** A key for the limits when this browser has signed in to this account before, else null. */
  knownBrowser(token: string | null, account: string): string | null;
  /** Runs work in one immediate transaction: read session, account, right and target again in it. The listeners hear of ended sessions once it is written, never when it threw. */
  change<T>(work: (changing: Changing) => T): T;
  /** Hears the ids of ended sessions, right after they ended. Returns the way to stop. */
  onEnd(listener: (ids: string[]) => void): () => void;
};

export function createSessions(_db: Db, _clock: Clock): Sessions {
  return { read: notBuilt, byId: notBuilt, list: notBuilt, use: notBuilt, confirmedFor: notBuilt, knownBrowser: notBuilt, change: notBuilt, onEnd: notBuilt };
}
