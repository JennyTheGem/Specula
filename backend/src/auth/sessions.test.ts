import { expect, onTestFinished, test, vi } from "vitest";
import { openDb } from "../db.ts";
import { newToken } from "../http/cookies.ts";
import { CONFIRMED, createSessions, MAX_KNOWN, MAX_SESSIONS, UNUSED } from "./sessions.ts";

const MINUTE = 60_000;
const DAY = 86_400_000;
const FROM = { address: "192.0.2.1", userAgent: "Mozilla/5.0 (X11; Linux x86_64; rv:146.0) Gecko/20100101 Firefox/146.0" };

function filled() {
  const db = openDb(":memory:");
  for (const id of ["a", "b"]) db.prepare("INSERT INTO accounts (id, name, hash, admin, ownPassword, createdAt) VALUES (?, ?, 'x', 0, 0, 0)").run(id, `name-${id}`);
  const time = { now: 1000 * DAY };
  const start = () => createSessions(db, () => time.now);
  const sessions = start();
  const ended: string[][] = [];
  sessions.onEnd((ids) => ended.push(ids));
  const open = (account = "a") => sessions.change((c) => c.open(account, FROM));
  const count = (table: string) => db.prepare(`SELECT count(*) FROM ${table}`).pluck().get();
  return { db, time, start, sessions, ended, open, count };
}

test("a session opens with its token only, and the database does not hold it", () => {
  const { db, sessions, open } = filled();
  const { id, token } = open();
  expect(sessions.read(token)).toEqual({ id, account: "a", signedInAt: 1000 * DAY, usedAt: 1000 * DAY, confirmedAt: 1000 * DAY, address: "192.0.2.1", browser: "Firefox", system: "Linux" });
  const { tokenHash } = db.prepare("SELECT tokenHash FROM sessions").get() as { tokenHash: Buffer };
  const stored = JSON.stringify(db.prepare("SELECT *, hex(tokenHash) FROM sessions").all());
  expect(stored).not.toContain(token);
  expect([null, id, newToken(), tokenHash.toString("base64url"), tokenHash.toString("hex")].map((other) => sessions.read(other))).toEqual(Array(5).fill(null));
});

test("it ends after 14 days without use and 30 days after the sign in", () => {
  const { time, sessions, open } = filled();
  const { token } = open();
  const alive = (at: number) => {
    time.now = 1000 * DAY + at;
    return sessions.read(token) !== null;
  };
  expect([alive(UNUSED - 1), alive(UNUSED)]).toEqual([true, false]);
  time.now = 1000 * DAY;
  const used = filled();
  const other = used.open();
  for (let day = 0; day < 30; day += 10) {
    used.time.now = (1000 + day) * DAY;
    used.sessions.use(other.id);
  }
  used.time.now = 1030 * DAY - 1;
  expect(used.sessions.read(other.token)).not.toBeNull();
  expect(used.sessions.list("a")).toHaveLength(1);
  used.time.now++;
  used.sessions.use(other.id);
  expect([used.sessions.read(other.token), used.sessions.byId(other.id), used.sessions.list("a")]).toEqual([null, null, []]);
  // The next sign in cleans up and tells.
  used.open();
  expect([used.count("sessions"), used.ended]).toEqual([1, [[other.id]]]);
});

test("a clock that is set back makes nothing longer", () => {
  const { time, sessions, open, start, ended, count } = filled();
  const { id, token } = open();
  sessions.change((c) => c.remember("a", null));
  time.now += 9 * MINUTE;
  expect(sessions.confirmedFor(sessions.read(token)!)).toBe(MINUTE);
  // A clock that is set right by a little ends nothing and gives nothing.
  time.now -= MINUTE / 2;
  expect(sessions.confirmedFor(sessions.read(token)!)).toBe(MINUTE);
  time.now -= 5 * MINUTE;
  expect([sessions.read(token), ended, count("sessions"), count("knownBrowsers")]).toEqual([null, [[id]], 0, 0]);
  const again = open();
  expect(sessions.confirmedFor(sessions.read(again.token)!)).toBe(CONFIRMED);
  // Also over a restart, and when a change is the first to see it.
  time.now -= DAY;
  const restarted = start();
  expect(restarted.change((c) => (c.confirm(again.id), restarted.read(again.token)))).toBeNull();
});

test("when they cannot be ended after the clock was set back, they do not count either", () => {
  const { db, time, sessions, open, ended } = filled();
  const { id, token } = open();
  db.exec("CREATE TRIGGER full BEFORE DELETE ON sessions BEGIN SELECT RAISE(ABORT, 'full'); END");
  time.now -= DAY;
  for (let i = 0; i < 2; i++) expect(() => sessions.read(token)).toThrow("full");
  db.exec("DROP TRIGGER full");
  expect([sessions.read(token), ended]).toEqual([null, [[id]]]);
});

test("the last use is written at most once a minute", () => {
  const { time, sessions, open } = filled();
  const { id } = open();
  const usedAt = (after: number) => {
    time.now = 1000 * DAY + after;
    sessions.use(id);
    return sessions.byId(id)!.usedAt - 1000 * DAY;
  };
  expect([MINUTE - 1, MINUTE, MINUTE + 1, 2 * MINUTE - 1, 5 * MINUTE].map(usedAt)).toEqual([0, MINUTE, MINUTE, MINUTE, 5 * MINUTE]);
});

test("when the last use cannot be written the session still counts, and it is tried again a minute later", () => {
  const { db, time, sessions, open } = filled();
  const warned = vi.spyOn(process, "emitWarning").mockImplementation(() => {});
  onTestFinished(() => warned.mockRestore());
  const { id, token } = open();
  const use = (after: number) => {
    time.now += after;
    sessions.use(id);
    return sessions.read(token)!.usedAt - 1000 * DAY;
  };
  db.pragma("query_only = ON");
  expect([use(MINUTE), use(MINUTE - 1)]).toEqual([0, 0]);
  expect(warned).toHaveBeenCalledTimes(1);
  expect(use(1)).toBe(0);
  expect(warned).toHaveBeenCalledTimes(2);
  db.pragma("query_only = OFF");
  expect([use(MINUTE - 1), use(1)]).toEqual([0, 3 * MINUTE]);
});

test("the oldest session of the account ends over the limit", () => {
  const { sessions, open, ended } = filled();
  const other = open("b");
  const ids = Array.from({ length: MAX_SESSIONS + 1 }, () => open().id);
  expect(ended).toEqual([[ids[0]]]);
  expect(sessions.list("a").map(({ id }) => id)).toEqual(ids.slice(1).reverse());
  expect(sessions.byId(other.id)).not.toBeNull();
});

test("ending takes one, or all of an account but one", () => {
  const { sessions, open, ended } = filled();
  const [one, two, three] = [open(), open(), open()];
  const other = open("b");
  sessions.change((c) => c.end({ id: one.id }));
  sessions.change((c) => c.end({ account: "a", except: two.id }));
  sessions.change((c) => c.end({ id: "nobody" }));
  expect(ended).toEqual([[one.id], [three.id]]);
  sessions.change((c) => c.end({ account: "a" }));
  expect([sessions.list("a"), sessions.list("b").map(({ id }) => id)]).toEqual([[], [other.id]]);
});

test("the listeners hear it after it is written, never when it threw, and one that fails keeps it from nobody", () => {
  const { db, sessions, open, ended } = filled();
  const { id } = open();
  expect(() =>
    sessions.change((c) => {
      c.end({ id });
      throw new Error("no");
    }),
  ).toThrow("no");
  expect([ended, sessions.byId(id)?.id]).toEqual([[], id]);
  const heard: unknown[] = [];
  const stop = sessions.onEnd(() => {
    heard.push([db.inTransaction, sessions.byId(id)]);
    throw new Error("a stream that is gone");
  });
  sessions.onEnd((ids) => heard.push(ids));
  sessions.change((c) => c.end({ id }));
  expect(heard).toEqual([[false, null], [id]]);
  stop();
  const next = open();
  sessions.change((c) => c.end({ id: next.id }));
  expect(heard).toHaveLength(3);
});

test("a change inside another transaction is refused, its listeners would hear too early", () => {
  const { db, sessions } = filled();
  expect(() => db.transaction(() => sessions.change(() => 1))()).toThrow("inside another");
  expect(() => sessions.change(() => sessions.change(() => 1))).toThrow("inside another");
});

test("a browser is known only to the accounts that signed in there, with a new token each time", () => {
  const { time, sessions, count } = filled();
  const first = sessions.change((c) => c.remember("a", null));
  const planted = newToken();
  const key = sessions.knownBrowser(first, "a");
  const second = sessions.change((c) => c.remember("b", first));
  // Else signing in to an own account would buy new tries for the other one.
  expect(sessions.knownBrowser(second, "a")).toBe(key);
  expect(new Set([first, second, sessions.change((c) => c.remember("b", planted))]).size).toBe(3);
  const known = (token: string | null, account: string) => sessions.knownBrowser(token, account) !== null;
  expect([known(first, "a"), known(planted, "b"), known(null, "a"), known(second, "a"), known(second, "b"), known(second, "nobody")]).toEqual([false, false, false, true, true, false]);
  expect(sessions.knownBrowser(second, "a")).not.toBe(sessions.knownBrowser(second, "b"));
  expect(sessions.knownBrowser(second, "a")).not.toContain(second);
  time.now += 90 * DAY - 1;
  expect(known(second, "a")).toBe(true);
  time.now++;
  expect(known(second, "a")).toBe(false);
  sessions.change((c) => c.remember("a", null));
  expect(count("knownBrowsers")).toBe(1);
});

test("the oldest known browser goes over the limit, and forgetting takes only those of one account", () => {
  const { time, sessions } = filled();
  const tokens = Array.from({ length: MAX_KNOWN + 1 }, () => (time.now++, sessions.change((c) => c.remember("a", null))));
  const other = sessions.change((c) => c.remember("b", null));
  const known = () => tokens.filter((token) => sessions.knownBrowser(token, "a"));
  expect(known()).toEqual(tokens.slice(1));
  sessions.change((c) => c.forget("a"));
  expect(known()).toEqual([]);
  expect(sessions.knownBrowser(other, "b")).not.toBeNull();
});
