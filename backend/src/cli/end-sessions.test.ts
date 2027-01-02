import { existsSync, mkdirSync, readdirSync, truncateSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { createPasswords } from "../auth/passwords.ts";
import { TIMES } from "../backups.ts";
import { LOOK } from "../live.ts";
import { IN_COPY } from "../ownCopies.ts";
import { PASSWORD } from "../testAccounts.ts";
import { folder, lastEntry, runCommand, specula, withAccounts, type Test } from "./testCommand.ts";

const ENTRY = { kind: "everyoneSignedOut", account: null, name: "script", details: "{}" };
const AFTER = "\nEveryone has to sign in again. All links to join are dead, those from Discord too: make new ones.\nPasswords, roles and two-factor are as they were.\n";
const signedOut = (sessions: string) => ({ code: 0, output: `Done. ${sessions} ended. Pages that are still open are signed out within about 5 seconds.${AFTER}` });
const NOBODY = { code: 0, output: `Done. Nobody was signed in.${AFTER}` };

function open(it: Test) {
  const { path, file } = folder(it);
  const db = withAccounts(file);
  it.onTestFinished(() => void db.close());
  /** All rows of the tables that IN_COPY calls so. */
  const rows = (what: "keep" | "door" | "twice") =>
    Object.fromEntries(Object.entries(IN_COPY).filter(([, one]) => one === what).map(([table]) => [table, db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all()]));
  const counts = (what: "door" | "twice") => Object.values(rows(what)).map((all) => all.length);
  return { path, db, rows, counts, endSessions: (...args: string[]) => runCommand("end-sessions", args, { DATA_DIR: path }) };
}

/** Three sessions, and at least one row in everything that opens a door or would happen twice. */
const FULL = `
  INSERT INTO sessions VALUES ('1', randomblob(32), 'o', 0, 0, 0, '192.0.2.1', NULL, NULL), ('2', randomblob(32), 'o', 0, 0, 0, '192.0.2.1', NULL, NULL), ('3', randomblob(32), 'm', 0, 0, 0, '192.0.2.2', NULL, NULL);
  INSERT INTO knownBrowsers VALUES (randomblob(32), 'o', 0), (randomblob(32), 'm', 0);
  INSERT INTO tickets VALUES (randomblob(32), 'a', 'x', 0, 0);
  INSERT INTO twoFactor VALUES ('a', 1);
  INSERT INTO recoveryCodes VALUES ('a', randomblob(32));
  INSERT INTO twoFactorSetups VALUES ('m', '3', 0);
  INSERT INTO secrets VALUES ('botToken', x'01'), ('twoFactor a', x'02'), ('twoFactorSetup m', x'03');
  INSERT INTO setupCode VALUES (1, randomblob(32));
  INSERT INTO setupBrowsers VALUES (randomblob(32), 0);
  INSERT INTO joinLinks (tokenHash, server, createdAt, id, name, note, maker) VALUES (randomblob(32), 'survival', 0, 'l', 'Friends', 'off', 'm');
  INSERT INTO joinLinks (tokenHash, server, guild, discordId, discordName, createdAt, until) VALUES (randomblob(32), 'survival', '1', '2', 'mo.ss', 0, 9);
  INSERT INTO joinRequests (server, uuid, name, at) VALUES ('survival', 'u', 'Mossfox', 0);
  INSERT INTO joinAnswers VALUES (randomblob(32), 'survival', 1, 'u', 'Mossfox', NULL, 0);
  INSERT INTO playerMessages (server, discordId, uuid, name, accepted, language, at) VALUES ('survival', '2', 'u', 'Mossfox', 1, 'en', 0);
  INSERT INTO banTries VALUES ('survival', 'u', 'Griefing')`;

// Several at the same moment: most of the time is the start of the command.
test.concurrent("ends every session, known browser, ticket, setup and link, says how many sessions, and keeps the rest", async (it) => {
  const { db, rows, counts, endSessions } = open(it);
  db.exec(FULL);
  expect(counts("door")).not.toContain(0);
  const before = rows("keep");
  expect(await endSessions()).toEqual(signedOut("3 sessions"));
  expect(new Set(counts("door"))).toEqual(new Set([0]));
  expect(lastEntry(db)).toEqual(ENTRY);
  db.exec("DELETE FROM activity");
  // The secret of a two-factor setup that was not finished goes with it.
  expect(rows("keep")).toEqual({ ...before, secrets: [{ purpose: "botToken", sealed: Buffer.from([1]) }, { purpose: "twoFactor a", sealed: Buffer.from([2]) }] });
}, 30_000);

test.concurrent("playerMessages and banTries stay", async (it) => {
  const { db, rows, counts, endSessions } = open(it);
  db.exec(FULL);
  const before = rows("twice");
  expect(counts("twice")).toEqual([1, 1]);
  expect((await endSessions()).code).toBe(0);
  expect(rows("twice")).toEqual(before);
}, 30_000);

test.concurrent("while Specula runs: an open stream hears ended within one look, and the old cookie opens nothing at once", async (it) => {
  const { path, db, endSessions } = open(it);
  db.prepare("UPDATE accounts SET hash = ? WHERE id = 'o'").run(await createPasswords().hash(PASSWORD, "known"));
  const { url, runs, signIn, status } = await specula(it, path);
  const cookie = await signIn();
  expect(await status(cookie)).toBe(200);

  const { body } = await fetch(`${url}/api/events`, { headers: { cookie } });
  let text = "";
  const over = (async () => {
    for await (const part of body!.pipeThrough(new TextDecoderStream())) text += part;
    return performance.now();
  })();
  await it.expect.poll(() => text, { timeout: 10_000 }).toContain('"type":"ready"');
  // Until the command it stays open.
  expect(text).not.toContain('"type":"ended"');

  expect(await endSessions()).toEqual(signedOut("1 session"));
  const done = performance.now();
  expect(await status(cookie)).toBe(401);
  // Twice as long as it says, for a busy computer. live.test.ts has the exact time.
  expect((await over) - done).toBeLessThan(2 * LOOK);
  expect(text.trimEnd().split("\n\n").at(-1)).toBe('data: {"type":"ended"}');

  // The same process goes on, and the password still counts.
  expect(runs()).toBe(true);
  expect(await status(await signIn())).toBe(200);
  expect(await status(cookie)).toBe(401);
}, 60_000);

test.concurrent("nobody was signed in, twice in a row, and something typed behind it", async (it) => {
  const { db, counts, endSessions } = open(it);
  const entries = () => db.prepare("SELECT count(*) FROM activity").pluck().get();
  expect(await endSessions("olivia")).toEqual({ code: 1, output: "Usage: npm run end-sessions, with nothing behind it.\n" });
  expect(entries()).toBe(0);
  for (const times of [1, 2]) {
    expect(await endSessions()).toEqual(NOBODY);
    expect([entries(), lastEntry(db)]).toEqual([times, ENTRY]);
  }
  // Links go also when nobody is signed in.
  db.exec(`${FULL}; DELETE FROM sessions`);
  expect(await endSessions()).toEqual(NOBODY);
  expect(new Set(counts("door"))).toEqual(new Set([0]));
}, 30_000);

test.concurrent("it changes nothing before the setup is finished, when it cannot write, or only a part, or without a database", async (it) => {
  const { db, rows, endSessions } = open(it);
  db.exec(FULL);
  const all = () => [rows("keep"), rows("door"), rows("twice")];
  let before = all();
  db.exec("CREATE TRIGGER noRoom BEFORE INSERT ON activity BEGIN SELECT RAISE(ABORT, 'no room'); END");
  expect(await endSessions()).toEqual({ code: 1, output: expect.stringMatching(/^Someone changed the database itself: /) });
  expect(all()).toEqual(before);
  db.exec("DROP TRIGGER noRoom; BEGIN IMMEDIATE");
  expect(await endSessions()).toEqual({ code: 1, output: expect.stringMatching(/^The database cannot be used right now, nothing was changed: [^\n]+ \(SQLITE_BUSY\)\.\n$/) });
  db.exec("ROLLBACK");
  expect(all()).toEqual(before);
  db.exec("DELETE FROM owner");
  before = all();
  expect(await endSessions()).toEqual({ code: 1, output: "Specula has no main owner yet: open it in a browser and finish the setup.\n" });
  expect(all()).toEqual(before);

  const { path, file } = folder(it);
  const { code, output } = await runCommand("end-sessions", [], { DATA_DIR: path });
  expect([code, output.trimEnd().split("\n").length, existsSync(file), readdirSync(path)]).toEqual([1, 1, false, []]);
}, 30_000);

test.concurrent("while Specula runs: a download that is under way ends too", async (it) => {
  const { path, db, endSessions } = open(it);
  db.prepare("UPDATE accounts SET hash = ? WHERE id = 'o'").run(await createPasswords().hash(PASSWORD, "known"));
  const folder = join(path, "backups", "survival");
  const file = join(folder, "1.tar.gz");
  // More than what lies between the two ends.
  const SIZE = 64_000_000;
  mkdirSync(folder, { recursive: true });
  writeFileSync(file, "");
  truncateSync(file, SIZE);
  const { url, signIn } = await specula(it, path);
  const cookie = await signIn();
  /** How much of it comes when nobody reads for longer than one look. */
  const load = async (meanwhile: () => Promise<unknown>) => {
    const { address } = (await (await fetch(`${url}/api/servers/survival/backups/1/download`, { method: "POST", headers: { cookie, origin: url, "x-specula": "1" } })).json()) as { address: string };
    const answer = await fetch(url + address, { headers: { cookie } });
    it.expect(answer.status).toBe(200);
    const reader = answer.body!.getReader();
    let got = (await reader.read()).value!.length;
    await meanwhile();
    await new Promise((resolve) => setTimeout(resolve, 2 * TIMES.look));
    try {
      for (let next = await reader.read(); !next.done; next = await reader.read()) got += next.value.length;
      return ["whole", got];
    } catch {
      return ["cut", got < SIZE];
    }
  };
  expect(await load(async () => {})).toEqual(["whole", SIZE]);
  expect(await load(endSessions)).toEqual(["cut", true]);
}, 60_000);

test.concurrent("a trigger that someone hid in the database: it ends what it can, says so, never that the sessions ended, and ends with 1", async (it) => {
  const { db, counts, endSessions } = open(it);
  const hide = (sql: string) => db.exec(`DROP TRIGGER IF EXISTS quiet; CREATE TRIGGER quiet ${sql}; END`);
  const said = { code: 1, output: expect.stringMatching(/^Someone changed the database itself: [^\n]+"npm run restore-own"\.\n$/) };
  db.exec(FULL);
  hide("BEFORE DELETE ON sessions BEGIN SELECT RAISE(IGNORE)");
  expect(await endSessions()).toEqual(said);
  expect(counts("door")).toContain(3);
  hide("AFTER INSERT ON activity BEGIN INSERT INTO sessions VALUES ('evil', zeroblob(32), 'o', 0, 0, 0, '192.0.2.9', NULL, NULL)");
  expect(await endSessions()).toEqual(said);
  expect([new Set(counts("door")), lastEntry(db)]).toEqual([new Set([0]), ENTRY]);
}, 30_000);
