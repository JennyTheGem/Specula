import { spawn } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test, type TestContext } from "vitest";
import { createPasswords } from "../auth/passwords.ts";
import { LOOK } from "../live.ts";
import { IN_COPY } from "../ownCopies.ts";
import { PASSWORD } from "../testAccounts.ts";
import { SECRET_KEY } from "../testParts.ts";
import { folder, lastEntry, runCommand, withAccounts, type Test } from "./testCommand.ts";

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

/** The real Specula in a process of its own, on a free port. */
async function specula({ onTestFinished, expect }: Test & Pick<TestContext, "expect">, path: string) {
  const child = spawn(process.execPath, [fileURLToPath(new URL("../main.ts", import.meta.url))], {
    env: { ...process.env, HOST: "", PORT: "0", PUBLISHED_ON: "", PUBLIC_URL: "", TRUSTED_PROXY: "", ALLOW_PLAIN_HTTP: "", DATA_DIR: path, SECRET_KEY, BOT_PORT: "0", BOT_HOST: "", ["BOT_SECRET"]: "", HELPER_SOCKET: "" },
  });
  let output = "";
  for (const stream of [child.stdout, child.stderr]) stream.on("data", (text) => (output += text));
  const ended = new Promise((resolve) => child.once("close", resolve));
  onTestFinished(async () => {
    child.kill();
    await ended;
  });
  const address = () => /listening at (http:\/\/127\.0\.0\.1:\d+)/.exec(output)?.[1] ?? output;
  await expect.poll(address, { timeout: 20_000 }).toMatch(/^http:\/\/\S+$/);
  return { url: address(), runs: () => child.exitCode === null };
}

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
  const { url, runs } = await specula(it, path);
  const signIn = () => fetch(`${url}/api/session`, { method: "POST", headers: { origin: url, "x-specula": "1", "content-type": "application/json" }, body: JSON.stringify({ name: "olivia", password: PASSWORD }) });
  const cookiesOf = (answer: Response) => answer.headers.getSetCookie().map((cookie) => cookie.split(";")[0]).join("; ");
  const status = async (cookie: string) => (await fetch(`${url}/api/accounts`, { headers: { cookie } })).status;
  const cookie = cookiesOf(await signIn());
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
  expect(await status(cookiesOf(await signIn()))).toBe(200);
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

test.concurrent("it changes nothing before the setup is finished, when it cannot write everything, or without a database", async (it) => {
  const { db, rows, endSessions } = open(it);
  db.exec(FULL);
  const all = () => [rows("keep"), rows("door"), rows("twice")];
  let before = all();
  db.exec("CREATE TRIGGER noRoom BEFORE INSERT ON activity BEGIN SELECT RAISE(ABORT, 'no room'); END");
  expect(await endSessions()).toEqual({ code: 1, output: expect.stringMatching(/^The database cannot be used right now, nothing was changed: no room \(SQLITE_\w+\)\.\n$/) });
  expect(all()).toEqual(before);
  db.exec("DROP TRIGGER noRoom; DELETE FROM owner");
  before = all();
  expect(await endSessions()).toEqual({ code: 1, output: "Specula has no main owner yet: open it in a browser and finish the setup.\n" });
  expect(all()).toEqual(before);

  const { path, file } = folder(it);
  const { code, output } = await runCommand("end-sessions", [], { DATA_DIR: path });
  expect([code, output.trimEnd().split("\n").length, existsSync(file), readdirSync(path)]).toEqual([1, 1, false, []]);
}, 30_000);
