import { createHash, randomUUID } from "node:crypto";
import { deviceOf } from "../../../shared/device.ts";
import type { Db } from "../db.ts";
import { LASTS, newToken } from "../http/cookies.ts";
import type { Clock } from "../parts.ts";

const MINUTE = 60_000;
/** A session ends after this long without use. */
export const UNUSED = 14 * 86_400_000;
/** How long dangerous actions work after the password was typed. */
export const CONFIRMED = 10 * MINUTE;
export const MAX_SESSIONS = 50;
export const MAX_KNOWN = 20;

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
  /** The session goes on with a new token, a copy of the old one opens nothing any more. */
  renew(id: string): string;
  /** Notes a finished sign in for this browser. Returns the token for its cookie, always a new one: the old one could be known to someone else. */
  remember(account: string, token: string | null): string;
  /** Forgets the known browsers of an account. */
  forget(account: string): void;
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
  /** A key for the limits when this browser has signed in to this account before, else null. It stays the same until the next sign in to this account, whoever else signs in there. */
  knownBrowser(token: string | null, account: string): string | null;
  /** Runs work in one immediate transaction: read session, account, right and target again in it. The listeners hear of ended sessions once it is written, never when it threw. */
  change<T>(work: (changing: Changing) => T): T;
  /** Hears the ids of ended sessions and their accounts, right after they ended. Returns the way to stop. */
  onEnd(listener: (ids: string[], accounts: Set<string>) => void): () => void;
  /** Runs work once the change around it is written and its ended sessions are told, never when it threw. The same function runs once for a change, however often it was given. Outside of one right away. */
  after(work: () => void): void;
};

const hashOf = (token: string) => createHash("sha256").update(token).digest();

/** failed gets the error of every write that did not work. */
export function createSessions(db: Db, clock: Clock, failed: (error: unknown) => void = () => {}): Sessions {
  const ROW = "SELECT id, account, signedInAt, usedAt, confirmedAt, address, browser, system FROM sessions";
  const byToken = db.prepare<[Buffer], SessionRow>(`${ROW} WHERE tokenHash = ?`);
  const byId = db.prepare<[string], SessionRow>(`${ROW} WHERE id = ?`);
  const ofAccount = db.prepare<[string], SessionRow>(`${ROW} WHERE account = ? ORDER BY usedAt DESC, signedInAt DESC, rowid DESC`);
  const touch = db.prepare("UPDATE sessions SET usedAt = ? WHERE id = ?");
  const known = db.prepare<[Buffer, string], { row: number; signedInAt: number }>("SELECT rowid AS row, signedInAt FROM knownBrowsers WHERE tokenHash = ? AND account = ?");
  const listeners = new Set<Parameters<Sessions["onEnd"]>[0]>();
  /** What waits for the change that runs. */
  let waiting: Set<() => void> | null = null;
  /** When the last use could not be written. */
  let failedAt = -Infinity;

  /** The latest time there was, also before a restart. */
  let latest = db.prepare<[], number>("SELECT max(coalesce((SELECT max(max(usedAt, confirmedAt)) FROM sessions), 0), coalesce((SELECT max(signedInAt) FROM knownBrowsers), 0))").pluck().get()!;
  /** Now, never before the latest. When the clock was set back by more than a minute nobody can tell how old a session is, so all end. */
  const now = () => {
    const time = clock();
    // Inside a transaction it could be undone. The next call outside finds it.
    if (time < latest - MINUTE && !db.inTransaction) {
      write(({ all }) => {
        all("DELETE FROM sessions");
        db.exec("DELETE FROM knownBrowsers");
      });
      // Only once it is written, else the next call takes them for young ones.
      latest = time;
    }
    latest = Math.max(latest, time);
    return latest;
  };

  const lasts = (row: SessionRow | undefined, time: number) => (row && time < row.usedAt + UNUSED && time < row.signedInAt + LASTS.session ? row : null);

  /** One immediate transaction. all runs a DELETE on sessions and collects who has to hear of it. */
  function write<T>(work: (tools: { all: (sql: string, ...values: unknown[]) => void }) => T): T {
    if (db.inTransaction) throw new Error("A change cannot run inside another transaction");
    const ended: { id: string; account: string }[] = [];
    const all = (sql: string, ...values: unknown[]) => void ended.push(...(db.prepare(`${sql} RETURNING id, account`).all(...values) as typeof ended));
    const later = new Set<() => void>();
    waiting = later;
    let result: T;
    try {
      result = db.transaction(() => work({ all })).immediate();
    } catch (error) {
      // First, or what it tells would wait for this change.
      waiting = null;
      failed(error);
      throw error;
    } finally {
      waiting = null;
    }
    const [ids, accounts] = [ended.map(({ id }) => id), new Set(ended.map(({ account }) => account))];
    for (const tell of [...(ended.length ? [...listeners].map((listener) => () => listener(ids, accounts)) : []), ...later]) {
      try {
        tell();
      } catch (error) {
        // The change is written, and the others have to hear of it too.
        process.emitWarning(error instanceof Error ? error : String(error));
      }
    }
    return result;
  }

  // now comes first everywhere: it can end what would be read.
  return {
    read(token) {
      if (token === null) return null;
      const time = now();
      return lasts(byToken.get(hashOf(token)), time);
    },
    byId(id) {
      const time = now();
      return lasts(byId.get(id), time);
    },
    list(account) {
      const time = now();
      return ofAccount.all(account).filter((row) => lasts(row, time));
    },
    use(id) {
      const time = now();
      const row = lasts(byId.get(id), time);
      if (!row || time - row.usedAt < MINUTE || Math.abs(time - failedAt) < MINUTE) return;
      try {
        touch.run(time, id);
      } catch (error) {
        // Such as a full disk: whoever is signed in can still look and free some. The session only ends sooner.
        failedAt = time;
        failed(error);
        process.emitWarning(error instanceof Error ? error : String(error));
      }
    },
    confirmedFor: ({ confirmedAt }) => Math.min(CONFIRMED, Math.max(0, confirmedAt + CONFIRMED - now())),
    knownBrowser(token, account) {
      if (token === null) return null;
      const time = now();
      const found = known.get(hashOf(token), account);
      return found && time < found.signedInAt + LASTS.known ? `${account} ${found.row} ${found.signedInAt}` : null;
    },
    change(work) {
      now();
      return write(({ all }) =>
        work({
          open(account, { address, userAgent }) {
            const time = now();
            all("DELETE FROM sessions WHERE usedAt <= ? OR signedInAt <= ?", time - UNUSED, time - LASTS.session);
            const { browser, system } = deviceOf(userAgent);
            const [id, token] = [randomUUID(), newToken()];
            db.prepare("INSERT INTO sessions (id, tokenHash, account, signedInAt, usedAt, confirmedAt, address, browser, system) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)").run(id, hashOf(token), account, time, time, time, address, browser, system);
            all("DELETE FROM sessions WHERE id IN (SELECT id FROM sessions WHERE account = ? ORDER BY signedInAt DESC, rowid DESC LIMIT -1 OFFSET ?)", account, MAX_SESSIONS);
            return { id, token };
          },
          end(which) {
            if ("id" in which) all("DELETE FROM sessions WHERE id = ?", which.id);
            else {
              all("DELETE FROM sessions WHERE account = ? AND id IS NOT ?", which.account, which.except ?? null);
              // A sign in that waits for its code ends too. tickets.ts writes it down.
              db.prepare("UPDATE tickets SET endsAt = 0 WHERE account = ?").run(which.account);
            }
          },
          confirm(id) {
            db.prepare("UPDATE sessions SET confirmedAt = ? WHERE id = ?").run(now(), id);
          },
          renew(id) {
            const token = newToken();
            db.prepare("UPDATE sessions SET tokenHash = ? WHERE id = ?").run(hashOf(token), id);
            return token;
          },
          remember(account, token) {
            const time = now();
            const next = newToken();
            db.prepare("DELETE FROM knownBrowsers WHERE signedInAt <= ?").run(time - LASTS.known);
            // The other accounts of this browser come along.
            if (token !== null) db.prepare("UPDATE knownBrowsers SET tokenHash = ? WHERE tokenHash = ?").run(hashOf(next), hashOf(token));
            db.prepare("INSERT INTO knownBrowsers (tokenHash, account, signedInAt) VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET signedInAt = excluded.signedInAt").run(hashOf(next), account, time);
            db.prepare("DELETE FROM knownBrowsers WHERE account = ? AND tokenHash NOT IN (SELECT tokenHash FROM knownBrowsers WHERE account = ? ORDER BY signedInAt DESC, rowid DESC LIMIT ?)").run(account, account, MAX_KNOWN);
            return next;
          },
          forget(account) {
            db.prepare("DELETE FROM knownBrowsers WHERE account = ?").run(account);
          },
        }),
      );
    },
    onEnd(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    after(work) {
      if (waiting) return void waiting.add(work);
      // It could still be undone.
      if (db.inTransaction) throw new Error("What pages hear of belongs into sessions.change");
      work();
    },
  };
}
