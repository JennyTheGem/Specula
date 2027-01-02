import { spawn } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, rmSync, statSync, truncateSync, utimesSync, writeFileSync, writeSync, closeSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import { expect, onTestFinished, test, vi } from "vitest";
import { buildApp } from "./app.ts";
import { createSessions } from "./auth/sessions.ts";
import { StartError } from "./config.ts";
import { migrate, migrations, openDb, type Db } from "./db.ts";
import { createDisk, LIMITS, type Disk } from "./disk.ts";
import type { Live } from "./live.ts";
import { RESERVE } from "./reserve.ts";
import { BEFORE_UPDATE, checkCopy, COPY_FOLDER, copyBeforeUpdate, CopyError, createOwnCopies, IN_COPY, writeCopy } from "./ownCopies.ts";
import { browser, filledApp } from "./testAccounts.ts";
import { testFolder, testParts } from "./testParts.ts";

const DAY = 86_400_000;
const MAY = Date.UTC(2027, 4, 10, 8);
const day = (at: number) => `specula-${new Date(at).toISOString().slice(0, 10)}.db`;
const OWNER = "INSERT INTO accounts (id, name, hash, admin, ownPassword, createdAt) VALUES ('a', 'olivia', 'x', 1, 1, 0); INSERT INTO owner VALUES (1, 'a');";

/** A database in a file, with an owner, and its folder for copies. */
function onDisk({ steps = migrations, owner = true } = {}) {
  const top = testFolder();
  const file = join(top, "specula.db");
  const copies = join(top, COPY_FOLDER);
  const open = (next = steps) => closed(openDb(file, next));
  const db = open();
  if (owner) db.exec(OWNER);
  return { top, file, copies, db, open, names: () => (existsSync(copies) ? readdirSync(copies).sort() : []) };
}
function closed(db: Db) {
  onTestFinished(() => void db.close());
  return db;
}
const look = (file: string) => closed(new Database(file, { readonly: true }));
/** Overwrites a part of a file, as a broken disk would. */
function damage(path: string, from: number, size: number) {
  const file = openSync(path, "r+");
  writeSync(file, Buffer.alloc(size, 7), 0, size, from);
  closeSync(file);
}
const MANY = "WITH RECURSIVE n (i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 5000) INSERT INTO activity (at, kind, name, details) SELECT i, 'setUp', 'olivia', '{}' FROM n";
const ROOMY: Pick<Disk, "looked" | "fits"> = { looked: async () => {}, fits: () => ({ fits: true }) };
/** The daily copies with a clock to move. */
function daily({ db, top }: Pick<ReturnType<typeof onDisk>, "db" | "top">, options: Parameters<typeof createOwnCopies>[1] = {}, live: Pick<Live, "send"> = { send() {} }, disk: Pick<Disk, "looked" | "fits"> = ROOMY) {
  const time = { now: MAY };
  // An older database fits no other part.
  const others = { sessions: createSessions(openDb(":memory:"), Date.now), live, log: { add: () => 0, kicked() {} } };
  const all = createOwnCopies({ ...others, disk, db, config: testParts({ config: { dataDir: top } }).config, clock: () => time.now }, options);
  onTestFinished(() => all.close());
  return { ...all, time };
}

test("every table says whether a copy keeps it", () => {
  const tables = openDb(":memory:").prepare<[], string>("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").pluck().all();
  expect(Object.keys(IN_COPY).sort()).toEqual(tables.sort());
});

test("a change right before is in the copy, and an old cookie opens nothing there", async () => {
  const on = onDisk({ owner: false });
  const { app, open } = await filledApp({ db: on.db });
  const page = open();
  await page.signIn("olivia");
  expect(await page.call("GET", "/api/session")).toEqual([200, expect.objectContaining({ status: "signedIn" })]);
  on.db.exec("UPDATE servers SET name = 'Right before' WHERE id = 'survival'");

  writeCopy(on.db, on.copies, "one.db", MAY);
  const [whole, plain] = [join(on.top, "whole.db"), join(on.top, "plain.db")];
  on.db.prepare("VACUUM INTO ?").run(whole);
  copyFileSync(on.file, plain);
  const nameIn = (db: Db) => db.prepare("SELECT name FROM servers WHERE id = 'survival'").pluck().get();
  expect(nameIn(look(join(on.copies, "one.db")))).toBe("Right before");
  expect(() => expect(nameIn(look(plain))).toBe("Right before")).toThrow();

  await page.send("DELETE", "/api/session");
  const cookies = async (file: string) => {
    const there = buildApp(testParts({ db: closed(openDb(file)) }));
    return (await browser(there, new Map(before)).call("GET", "/api/session"))[1]["status"];
  };
  const again = open();
  await again.signIn("olivia");
  const before = again.cookies;
  // The same with one that has it all shows that the cookie is right.
  rmSync(whole);
  on.db.prepare("VACUUM INTO ?").run(whole);
  writeCopy(on.db, on.copies, "two.db", MAY);
  await app.close();
  expect([await cookies(whole), await cookies(join(on.copies, "two.db"))]).toEqual(["signedIn", "signedOut"]);
});

test("nothing of what opens a door can be read in the file, all the rest is there, and it is one single file", async () => {
  const on = onDisk();
  const { db, copies, top, names } = on;
  const mark = (i: number) => `MARK-${String(i).padStart(27, "0")}`;
  const blob = (i: number) => Buffer.from(mark(i));
  const uuid = "1".repeat(36);
  db.exec(`INSERT INTO servers (id, name, type, version, memory, createdAt) VALUES ('survival', 'Survival', 'Vanilla', '1.21.11', 4, 0);
    INSERT INTO roles VALUES ('a', 'survival', 'helper'); INSERT INTO settings VALUES ('survival', 'join', '{}'); INSERT INTO commands VALUES ('c', 'survival', 'Day', 'time set day');
    INSERT INTO callsOff VALUES ('skins'); INSERT INTO eula VALUES (1, 'a', 'olivia', 0); INSERT INTO activity (at, kind, name, details) VALUES (0, 'setUp', 'olivia', '{}');
    INSERT INTO secrets VALUES ('botToken', x'01'), ('twoFactor a', x'02'); INSERT INTO bot (id, tokenSetAt) VALUES (1, 0); INSERT INTO botChannels VALUES ('1', '2', '3', 'survival', 'log');
    INSERT INTO skins VALUES ('${uuid}', 0, 0); INSERT INTO whitelist VALUES ('survival', '${uuid}', 'Mossfox'); INSERT INTO operators VALUES ('survival', '${uuid}', 'Mossfox');
    INSERT INTO bans (server, uuid, name, source) VALUES ('survival', '${uuid}', 'Griefel', 'Rcon'); INSERT INTO seenPlayers (server, uuid, name, firstSeen, lastSeen) VALUES ('survival', '${uuid}', 'Mossfox', 0, 0);
    INSERT INTO discordNames VALUES ('survival', '${uuid}', 'Mossfox', '1', 'mo.ss'); INSERT INTO declines VALUES ('survival', '1', 0);
    INSERT INTO twoFactor VALUES ('a', 1); INSERT INTO recoveryCodes VALUES ('a', zeroblob(32)); INSERT INTO joinRequests (server, uuid, name, at) VALUES ('survival', '${uuid}', 'Mossfox', 0);
    INSERT INTO backups (server, number, at, bytes, automatic, type, version, inDoubt, leftOut) VALUES ('survival', 1, 0, 1, 1, 'Vanilla', '1.21.11', 1, 2);
    INSERT INTO maintenance VALUES ('survival', 0, 0, '', '[]', 1); INSERT INTO playHours VALUES ('survival', 0, 1); INSERT INTO visits VALUES ('survival', '${uuid}', 0, 1)`);
  db.prepare("INSERT INTO setupCode VALUES (1, ?)").run(blob(0));
  // Enough to fill many pages, so that some of them were moved within the file.
  for (let i = 1; i <= 400; i++) {
    db.prepare("INSERT INTO sessions (id, tokenHash, account, signedInAt, usedAt, confirmedAt, address) VALUES (?, ?, 'a', 0, 0, 0, ?)").run(mark(i), blob(i), mark(i));
    db.prepare("INSERT INTO knownBrowsers VALUES (?, 'a', 0)").run(blob(i));
    db.prepare("INSERT INTO tickets VALUES (?, 'a', ?, 0, 0)").run(blob(i), mark(i));
    db.prepare("INSERT INTO setupBrowsers VALUES (?, 0)").run(blob(i));
    db.prepare("INSERT INTO joinLinks (tokenHash, server, createdAt, id, name, note, maker) VALUES (?, 'survival', 0, ?, ?, 'off', 'a')").run(blob(i), mark(i), mark(i));
    db.prepare("INSERT INTO joinAnswers (tokenHash, server, request, uuid, name, at) VALUES (?, 'survival', ?, 'u', ?, 0)").run(blob(i), i, mark(i));
    db.prepare("INSERT INTO playerMessages (server, discordId, uuid, name, accepted, language, at) VALUES ('survival', ?, 'u', ?, 1, 'en', 0)").run(mark(i), mark(i));
    db.prepare("INSERT INTO banTries VALUES ('survival', ?, ?)").run(mark(i), mark(i));
  }
  db.prepare("INSERT INTO twoFactorSetups VALUES ('a', ?, 0)").run(mark(1));
  db.prepare("INSERT INTO secrets VALUES ('twoFactorSetup a', ?)").run(blob(1));
  const rows = (from: Db, what: "keep" | "empty") => Object.fromEntries(Object.entries(IN_COPY).filter(([, one]) => (one === "keep") === (what === "keep")).map(([table]) => [table, from.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all()]));
  const count = (from: Db, what: "keep" | "empty") => Object.values(rows(from, what)).map((all) => all.length);
  expect([...count(db, "keep"), ...count(db, "empty")]).not.toContain(0);

  const whole = join(top, "whole.db");
  db.prepare("VACUUM INTO ?").run(whole);
  expect(readFileSync(whole).includes("MARK-")).toBe(true);
  writeCopy(db, copies, "one.db", MAY);
  const bytes = readFileSync(join(copies, "one.db"));
  expect(bytes.includes("MARK-")).toBe(false);
  // The daily one is made from a connection of its own.
  await daily(on).look();
  expect(readFileSync(join(copies, day(MAY))).includes("MARK-")).toBe(false);
  rmSync(join(copies, day(MAY)));
  // 1: no -wal belongs to it.
  expect([bytes[18], bytes[19], names()]).toEqual([1, 1, ["one.db"]]);
  const copy = look(join(copies, "one.db"));
  expect(() => checkCopy(copy)).not.toThrow();
  expect(new Set(count(copy, "empty"))).toEqual(new Set([0]));
  db.exec("DELETE FROM secrets WHERE purpose = 'twoFactorSetup a'");
  expect(rows(copy, "keep")).toEqual(rows(db, "keep"));
  // Numbers that were used never come back.
  expect(copy.prepare("SELECT seq FROM sqlite_sequence WHERE name = 'playerMessages'").pluck().get()).toBe(400);
  expect(copy.pragma("user_version", { simple: true })).toBe(migrations.length);
});

test.skipIf(process.platform === "win32")("nobody else may read them, also in a folder that was open to all", () => {
  const { db, copies } = onDisk();
  mkdirSync(copies, { mode: 0o755 });
  writeCopy(db, copies, "one.db", MAY);
  expect([copies, join(copies, "one.db")].map((each) => (statSync(each).mode & 0o777).toString(8))).toEqual(["700", "600"]);
});

test("one a day, the newest seven, also after days when it was off, and what is not ours stays", async () => {
  const on = onDisk();
  const copies = daily(on);
  await copies.look();
  expect(on.names()).toEqual([day(MAY)]);
  const first = statSync(join(on.copies, day(MAY)));
  copies.time.now += 15 * 3_600_000;
  await copies.look();
  expect(statSync(join(on.copies, day(MAY))).ino).toBe(first.ino);
  const foreign = ["holiday.db", "specula-2027-13-45.db", "specula-2027-05-01.db.old", "specula-2027-05-01 (1).db"];
  for (const name of foreign) writeFileSync(join(on.copies, name), "mine");
  mkdirSync(join(on.copies, "specula-2020-01-01.db"));
  // A week off in between.
  const days = [0, 1, 2, 3, 11, 12, 13, 14, 15].map((after) => MAY + after * DAY);
  for (copies.time.now of days) await copies.look();
  expect(copies.problem()).toBeNull();
  expect(on.names()).toEqual([...foreign, "specula-2020-01-01.db", ...days.slice(-7).map(day)].sort());
}, 60_000);

test("it looks by itself at the start and then again and again", async () => {
  const on = onDisk();
  const copies = daily(on, { every: 20 });
  copies.begin();
  await expect.poll(on.names).toEqual([day(MAY)]);
  copies.time.now += DAY;
  await expect.poll(on.names).toEqual([day(MAY), day(MAY + DAY)]);
});

test("without an owner there is none, neither daily nor before an update", async () => {
  const on = onDisk({ steps: migrations.slice(0, -1), owner: false });
  const copies = daily(on);
  await copies.look();
  on.open(migrations);
  expect([on.names(), copies.problem()]).toEqual([[], null]);
});

test("a clock that was ahead once leaves nothing that stays for ever", async () => {
  const on = onDisk();
  const copies = daily(on);
  for (copies.time.now of [MAY, MAY + 1000 * DAY, MAY + 1001 * DAY, MAY + 2 * DAY]) await copies.look();
  expect(on.names()).toEqual([MAY, MAY + 2 * DAY, MAY + 1000 * DAY, MAY + 1001 * DAY].map(day));
  for (let after = 3; after <= 8; after++) {
    copies.time.now = MAY + after * DAY;
    await copies.look();
  }
  expect(on.names()).toEqual([2, 3, 4, 5, 6, 7, 8].map((after) => day(MAY + after * DAY)));
  // Ahead by hours: the day that it made already gets its own once it is there.
  copies.time.now = MAY + 9 * DAY + 9 * 3_600_000;
  await copies.look();
  on.db.exec("UPDATE accounts SET name = 'later'");
  copies.time.now = MAY + 9 * DAY;
  await copies.look();
  expect(look(join(on.copies, day(MAY + 9 * DAY))).prepare("SELECT name FROM accounts").pluck().get()).toBe("later");
}, 60_000);

test("a clock that is years behind costs none of the good ones", async () => {
  const on = onDisk();
  const copies = daily(on);
  const days = [0, 1, 2, 3, 4, 5, 6].map((after) => MAY + after * DAY);
  for (copies.time.now of [...days, 0]) await copies.look();
  expect(on.names()).toEqual([0, ...days].map(day));
  copies.time.now = MAY + 7 * DAY;
  await copies.look();
  expect(on.names()).toEqual([...days.slice(1), MAY + 7 * DAY].map(day));
}, 60_000);

/** A disk that is full in the middle of it. */
const fullDisk = { pragma() {}, prepare: () => ({ run: (path: string) => (writeFileSync(path, "half"), writeFileSync(`${path}-journal`, "half"), raise("SQLITE_FULL")) }) } as unknown as Db;
const raise = (code: string) => {
  throw Object.assign(new Error("made up"), { code });
};

test("when one fails the good ones are all still there, no half file is left, and the next good one ends it", async () => {
  const on = onDisk();
  let broken = true;
  const copies = daily(on, { write: ({ folder, name, at }) => ({ done: Promise.resolve().then(() => void writeCopy(broken ? fullDisk : on.db, folder, name, at)), stop: async () => {} }) });
  broken = false;
  for (let after = 0; after < 7; after++) {
    copies.time.now = MAY + after * DAY;
    await copies.look();
  }
  const good = on.names();
  expect(good).toHaveLength(7);
  const bytes = () => on.names().map((name) => readFileSync(join(on.copies, name)).toString("latin1").length);
  const before = bytes();
  broken = true;
  copies.time.now += DAY;
  for (let i = 0; i < 3; i++) await copies.look();
  expect([on.names(), bytes(), copies.problem()]).toEqual([good, before, "full"]);
  broken = false;
  await copies.look();
  expect([on.names(), copies.problem()]).toEqual([[...good.slice(1), day(copies.time.now)], null]);
}, 60_000);

/** What is free, in bytes. */
const disk = (free: number) => ({ type: 0, bsize: 1, blocks: 1e12, bfree: free, bavail: free, files: 0, ffree: 0 });
const sizeOf = ({ file, db }: Pick<ReturnType<typeof onDisk>, "file" | "db">) => (db.pragma("wal_checkpoint(TRUNCATE)"), statSync(file).size);

test("the daily one leaves 2 GB free, also at the start before anyone looked, and comes once there is room", async () => {
  const on = onDisk();
  let free = LIMITS.keep + sizeOf(on) - 1;
  const watched = createDisk(on.top, { every: 5, size: 1, look: async () => disk(free) });
  onTestFinished(watched.close);
  const copies = daily(on, {}, undefined, watched);
  watched.begin();
  await copies.look();
  expect([copies.problem(), on.names()]).toEqual(["full", []]);
  free++;
  await expect.poll(watched.free).toBe(free);
  await copies.look();
  expect([copies.problem(), on.names()]).toEqual([null, [day(MAY)]]);
  // The one of today is there, so it needs no room.
  free = LIMITS.full;
  await expect.poll(watched.isShort).toBe(true);
  await copies.look();
  expect(copies.problem()).toBeNull();
  copies.time.now += DAY;
  await copies.look();
  expect([copies.problem(), on.names()]).toEqual(["full", [day(MAY)]]);
});

test("one that waits for the first look at the disk does not begin after Specula stopped", async () => {
  const on = onDisk();
  let go = () => {};
  const copies = daily(on, {}, undefined, { ...ROOMY, looked: () => new Promise((resolve) => (go = resolve)) });
  const looking = copies.look();
  await copies.close();
  go();
  await looking;
  expect([copies.problem(), existsSync(join(on.copies, day(MAY)))]).toEqual([null, false]);
});

test("an update goes on with 1.5 GB free, needs twice the database and 100 MB, and changes nothing without them", () => {
  const on = onDisk();
  const needed = 2 * sizeOf(on) + 100 * 1024 ** 2;
  on.db.close();
  const update = (free: () => number) => () => openDb(on.file, [...migrations, "UPDATE accounts SET name = 'after'"], () => disk(free())).close();
  const now = () => {
    const db = new Database(on.file, { readonly: true });
    const found = [db.pragma("user_version", { simple: true }), db.prepare("SELECT name FROM accounts").pluck().get()];
    db.close();
    return [...found, on.names()];
  };
  const before = readFileSync(on.file);
  expect(update(() => needed - 1)).toThrow(StartError);
  expect(update(() => needed - 1)).toThrow(/^Specula could not copy its database into [^\n]+ before the update, so nothing was changed, and the disk has too little room, 10[12] MB have to be free: make room, then start Specula again\.$/);
  expect([now(), readFileSync(on.file).equals(before)]).toEqual([[migrations.length, "olivia", []], true]);
  // The last one: a disk that does not tell holds up no update.
  for (const free of [() => needed, () => 1.5 * 1024 ** 3, () => raise("EIO")]) {
    update(free)();
    expect(now()).toEqual([migrations.length + 1, "after", [BEFORE_UPDATE]]);
    rmSync(join(on.copies, BEFORE_UPDATE));
    writeFileSync(on.file, before);
  }
});

test("the reserve goes for the copy before an update when that makes it enough, and only then", () => {
  const on = onDisk();
  const needed = 2 * sizeOf(on) + 100 * 1024 ** 2;
  const reserve = join(on.top, RESERVE);
  writeFileSync(reserve, "x".repeat(8192));
  const update = (free: number) => () => copyBeforeUpdate(on.db, migrations.length, () => disk(free));
  const now = () => [existsSync(reserve), on.names()];
  expect(update(needed - 8193)).toThrow(/has too little room/);
  expect(now()).toEqual([true, []]);
  update(needed)();
  expect(now()).toEqual([true, [BEFORE_UPDATE]]);
  rmSync(join(on.copies, BEFORE_UPDATE));
  update(needed - 8192)();
  expect(now()).toEqual([false, [BEFORE_UPDATE]]);
});

test("a copy before an update that finds the disk full is tried once more without the reserve", () => {
  const on = onDisk();
  const reserve = join(on.top, RESERVE);
  const { prepare } = on.db;
  let tries = 0;
  let isFull = () => existsSync(reserve);
  vi.spyOn(on.db, "prepare").mockImplementation((sql: string) => (sql.startsWith("VACUUM") && (tries++, isFull()) ? raise("SQLITE_FULL") : prepare.call(on.db, sql)) as never);
  writeFileSync(reserve, "x");
  copyBeforeUpdate(on.db, migrations.length);
  expect([tries, existsSync(reserve), on.names()]).toEqual([2, false, [BEFORE_UPDATE]]);
  rmSync(join(on.copies, BEFORE_UPDATE));
  isFull = () => true;
  for (const made of [true, false]) {
    if (made) writeFileSync(reserve, "x");
    tries = 0;
    expect(() => copyBeforeUpdate(on.db, migrations.length)).toThrow(/has too little room/);
    expect([tries, on.names()]).toEqual([made ? 2 : 1, []]);
  }
});

test("what the -wal holds counts too before an update", () => {
  const on = onDisk();
  on.db.exec(MANY);
  const all = statSync(on.file).size + statSync(`${on.file}-wal`).size;
  expect(statSync(`${on.file}-wal`).size).toBeGreaterThan(50_000);
  const update = (free: number) => () => copyBeforeUpdate(on.db, migrations.length, () => disk(free));
  expect(update(2 * all + 100 * 1024 ** 2 - 1)).toThrow(StartError);
  expect(update(2 * all + 100 * 1024 ** 2)).not.toThrow();
});

test("only who manages all servers hears that one failed, until one works, and the log has it once", async () => {
  const on = onDisk({ owner: false });
  const time = { now: MAY };
  const given = { db: on.db, config: { dataDir: on.top }, clock: () => time.now };
  const { app, parts, fill, open } = await filledApp(given);
  onTestFinished(() => app.close());
  await fill.account("nora", { roles: { survival: "admin" } });
  const hear = async (name: string) => {
    const page = open();
    await page.signIn(name);
    return page.listen();
  };
  const told = ({ heard }: Awaited<ReturnType<typeof hear>>) => heard().flatMap((event) => (event.type === "ownCopy" ? [event.problem] : []));
  const entries = () => on.db.prepare("SELECT name, server, details FROM activity WHERE kind = 'ownCopyFailed'").raw().all();
  await parts.ownCopies.look();
  const pages = await Promise.all(["olivia", "adam", "nora", "mira", "jonas"].map(hear));
  const all = () => pages.map(told);
  expect(all()).toEqual([[], [], [], [], []]);

  time.now += DAY;
  const inTheWay = join(on.copies, day(time.now));
  mkdirSync(join(inTheWay, "x"), { recursive: true });
  for (let i = 0; i < 3; i++) {
    time.now += 1000;
    await parts.ownCopies.look();
  }
  await expect.poll(all).toEqual([["folder"], ["folder"], [], [], []]);
  for (const page of pages.slice(2)) expect(page.text()).not.toContain("ownCopy");
  // Who comes later hears it at the start, by the same rule.
  expect([told(await hear("adam")), told(await hear("nora")), told(await hear("mira"))]).toEqual([["folder"], [], []]);
  expect(entries()).toEqual([["server", null, "{}"]]);
  // After a start of Specula too, and it is still no news for the log.
  const again = testParts(given).ownCopies;
  await again.look();
  expect([again.problem(), entries().length]).toEqual(["folder", 1]);

  rmSync(inTheWay, { recursive: true });
  await parts.ownCopies.look();
  await expect.poll(all).toEqual([["folder", null], ["folder", null], [], [], []]);
  expect(told(await hear("adam"))).toEqual([]);
  time.now += DAY;
  mkdirSync(join(on.copies, day(time.now), "x"), { recursive: true });
  await parts.ownCopies.look();
  expect(entries()).toHaveLength(2);
});

test("a second failure gets its entry also when nobody can look into the folder", async () => {
  const on = onDisk({ owner: false });
  const time = { now: MAY };
  const { app, parts } = await filledApp({ db: on.db, config: { dataDir: on.top }, clock: () => time.now });
  onTestFinished(() => app.close());
  const seen = [];
  for (let i = 0; i < 2; i++) {
    rmSync(on.copies, { recursive: true, force: true });
    writeFileSync(on.copies, "");
    for (let again = 0; again < 2; again++) await parts.ownCopies.look();
    seen.push([parts.ownCopies.problem(), on.db.prepare("SELECT count(*) FROM activity WHERE kind = 'ownCopyFailed'").pluck().get()]);
    rmSync(on.copies);
    time.now += DAY;
    await parts.ownCopies.look();
    time.now += DAY;
  }
  expect(seen).toEqual([["folder", 1], ["folder", 2]]);
});

test("a damaged database with a page open ends nothing", async () => {
  const on = onDisk({ owner: false });
  const time = { now: MAY };
  const { app, parts, open } = await filledApp({ db: on.db, config: { dataDir: on.top }, clock: () => time.now });
  onTestFinished(() => app.close());
  const page = open();
  await page.signIn("olivia");
  await page.listen();
  await parts.ownCopies.look();
  on.db.pragma("wal_checkpoint(TRUNCATE)");
  damage(on.file, 4096, statSync(on.file).size - 4096);
  on.db.pragma("shrink_memory");
  time.now += DAY;
  await parts.ownCopies.look();
  expect(parts.ownCopies.problem()).toBe("broken");
});

test("pages that could not hear it hear it with the next look", async () => {
  const heard: unknown[] = [];
  let deaf = true;
  const on = onDisk();
  const live = { send: (event: unknown) => (deaf ? raise("SQLITE_IOERR") : heard.push(event)) };
  const copies = daily(on, { write: () => ({ done: Promise.reject(new CopyError("full")), stop: async () => {} }) }, live);
  await copies.look();
  deaf = false;
  for (let i = 0; i < 2; i++) await copies.look();
  expect(heard).toEqual([{ type: "ownCopy", problem: "full" }]);
});

test("a folder it cannot use and a damaged database are told apart, and the good ones stay", async () => {
  const on = onDisk();
  const copies = daily(on);
  await copies.look();
  // In the place of the next one stands something that cannot be replaced.
  mkdirSync(join(on.copies, day(MAY + DAY)));
  writeFileSync(join(on.copies, day(MAY + DAY), "x"), "");
  copies.time.now += DAY;
  await copies.look();
  expect([copies.problem(), on.names()]).toEqual(["folder", [day(MAY), day(MAY + DAY)]]);

  on.db.exec(MANY);
  on.db.pragma("wal_checkpoint(TRUNCATE)");
  damage(on.file, statSync(on.file).size - 60_000, 40_000);
  copies.time.now += DAY;
  await copies.look();
  expect([copies.problem(), on.names()]).toEqual(["broken", [day(MAY), day(MAY + DAY)]]);
  rmSync(on.copies, { recursive: true });
  writeFileSync(on.copies, "");
  await copies.look();
  expect(copies.problem()).toBe("folder");
}, 60_000);

test("before an update one single copy is made, and 20 that fail cost none of the daily ones", async () => {
  const on = onDisk();
  const copies = daily(on);
  for (let after = 0; after < 7; after++) {
    copies.time.now = MAY + after * DAY;
    await copies.look();
  }
  const good = on.names();
  expect(good).toHaveLength(7);
  on.db.close();
  const version = () => look(on.file).pragma("user_version", { simple: true });
  for (let i = 0; i < 20; i++) expect(() => openDb(on.file, [...migrations, "UPDATE accounts SET name = 'wrong'", "nonsense"])).toThrow(/nonsense/);
  expect([on.names(), version()]).toEqual([[...good, BEFORE_UPDATE].sort(), migrations.length]);

  on.open([...migrations, "UPDATE accounts SET name = 'after'"]);
  const copy = look(join(on.copies, BEFORE_UPDATE));
  expect([version(), copy.pragma("user_version", { simple: true }), copy.prepare("SELECT name FROM accounts").pluck().get()]).toEqual([migrations.length + 1, migrations.length, "olivia"]);
  // The same version again: nothing to copy.
  copy.close();
  rmSync(join(on.copies, BEFORE_UPDATE));
  on.open([...migrations, "UPDATE accounts SET name = 'after'"]);
  expect(on.names().filter((name) => name === BEFORE_UPDATE)).toEqual([]);
}, 60_000);

test("no copy, no update: the start stops with one sentence that says what helps, and nothing changed", () => {
  const on = onDisk();
  on.db.close();
  writeFileSync(on.copies, "");
  let said: unknown;
  try {
    openDb(on.file, [...migrations, "DELETE FROM owner"]);
  } catch (error) {
    said = error;
  }
  expect(said).toBeInstanceOf(StartError);
  expect((said as Error).message).toMatch(/^Specula could not copy its database into [^\n]+ before the update, so nothing was changed, and it may not write there: give it the right to write into that folder, then start Specula again\.$/);
  const db = look(on.file);
  expect([db.pragma("user_version", { simple: true }), db.prepare("SELECT count(*) FROM owner").pluck().get()]).toEqual([migrations.length, 1]);
});

test("a try of the update that comes too late never puts the new database in the place of the old one", () => {
  const on = onDisk();
  writeCopy(on.db, on.copies, BEFORE_UPDATE, MAY, migrations.length);
  on.db.exec("UPDATE accounts SET name = 'after'");
  on.db.pragma(`user_version = ${migrations.length + 1}`);
  expect(writeCopy(on.db, on.copies, BEFORE_UPDATE, MAY, migrations.length)).toBe(false);
  expect(on.names()).toEqual([BEFORE_UPDATE]);
  expect(look(join(on.copies, BEFORE_UPDATE)).prepare("SELECT name FROM accounts").pluck().get()).toBe("olivia");
});

test("databases of every older version can be copied", () => {
  const top = testFolder();
  for (let version = 1; version < migrations.length; version++) {
    const file = join(top, String(version), "specula.db");
    mkdirSync(join(top, String(version)));
    const old = new Database(file);
    migrate(old, migrations.slice(0, version));
    old.exec(OWNER);
    old.close();
    openDb(file).close();
    const copy = new Database(join(top, String(version), COPY_FOLDER, BEFORE_UPDATE), { readonly: true });
    expect([copy.pragma("user_version", { simple: true }), copy.prepare("SELECT name FROM accounts").pluck().get()]).toEqual([version, "olivia"]);
    copy.close();
  }
}, 60_000);

test("the one from before an update goes after 30 days, and not before a good one of today", async () => {
  const on = onDisk();
  const copies = daily(on);
  const update = join(on.copies, BEFORE_UPDATE);
  const made = (at: number) => (writeCopy(on.db, on.copies, BEFORE_UPDATE, at), existsSync(update));
  copies.time.now = MAY - DAY;
  await copies.look();
  copies.time.now = MAY;
  expect(made(MAY - 30 * DAY + 1000)).toBe(true);
  await copies.look();
  expect(existsSync(update)).toBe(true);
  copies.time.now += 2000;
  await copies.look();
  expect(existsSync(update)).toBe(false);
  // From a clock that was ahead: its 30 days begin now.
  made(MAY + 400 * DAY);
  await copies.look();
  expect(statSync(update).mtimeMs).toBe(copies.time.now);
  made(MAY - 50 * DAY);
  copies.time.now += DAY;
  mkdirSync(join(on.copies, day(copies.time.now), "x"), { recursive: true });
  await copies.look();
  expect(existsSync(update)).toBe(true);
});

test("one look with a wrong clock never costs the copy from before an update", async () => {
  const on = onDisk();
  const copies = daily(on);
  for (copies.time.now of [MAY - DAY, MAY]) await copies.look();
  writeCopy(on.db, on.copies, BEFORE_UPDATE, MAY);
  for (const wrong of [0, DAY, MAY + 1000 * DAY]) {
    for (copies.time.now of [wrong, MAY + 1000]) await copies.look();
    expect([on.names().includes(BEFORE_UPDATE), on.names().includes(day(wrong))]).toEqual([true, true]);
  }
  expect(statSync(join(on.copies, BEFORE_UPDATE)).mtimeMs).toBe(MAY);
});

test("an update while the clock is years behind leaves a copy that stays", async () => {
  const on = onDisk();
  const copies = daily(on);
  for (copies.time.now of [MAY - DAY, MAY]) await copies.look();
  vi.useFakeTimers({ toFake: ["Date"], now: 0 });
  onTestFinished(() => void vi.useRealTimers());
  on.open([...migrations, "UPDATE accounts SET name = 'after'"]);
  vi.useRealTimers();
  copies.time.now = MAY + 1000;
  await copies.look();
  expect(on.names()).toContain(BEFORE_UPDATE);
});

const PART = (pid: number) => `.specula-copy-${pid}-00000000-0000-4000-8000-000000000000`;

test("what a killed process left goes, what another one writes right now stays", async () => {
  const on = onDisk();
  const copies = daily(on);
  const other = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"]);
  const gone = spawn(process.execPath, ["-e", ""]);
  onTestFinished(() => void other.kill());
  await new Promise((resolve) => gone.once("close", resolve));
  mkdirSync(on.copies);
  for (const pid of [other.pid!, gone.pid!, process.pid]) for (const end of ["", "-journal"]) writeFileSync(join(on.copies, PART(pid) + end), "half");
  // Its number belongs to another program by now.
  const old = join(on.copies, PART(other.pid!).replace(/0$/, "1"));
  writeFileSync(old, "half");
  utimesSync(old, Date.now() / 1000 - 7200, Date.now() / 1000 - 7200);
  await copies.look();
  expect(on.names()).toEqual([PART(other.pid!), `${PART(other.pid!)}-journal`, day(MAY)]);
});

test("a large one keeps nobody waiting, and a stop in the middle of it leaves nothing", async () => {
  const on = onDisk();
  on.db.exec("WITH RECURSIVE n (i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 60000) INSERT INTO activity (at, kind, name, details) SELECT i, 'setUp', 'olivia', hex(randomblob(60)) FROM n");
  const copies = daily(on);
  let answered = 0;
  const calls = setInterval(() => (on.db.exec("UPDATE accounts SET createdAt = createdAt + 1"), answered++), 1);
  onTestFinished(() => clearInterval(calls));
  await copies.look();
  expect(answered).toBeGreaterThan(3);
  expect(on.names()).toEqual([day(MAY)]);

  for (const wait of [0, 1, 2]) {
    const next = daily(on);
    next.time.now += (wait + 1) * DAY;
    const looking = next.look();
    // 0: before it has begun, then while the file grows, then a while later.
    if (wait) await expect.poll(() => on.names().some((name) => name.startsWith(".specula-copy-")), { interval: 5 }).toBe(true);
    if (wait === 2) await new Promise((resolve) => setTimeout(resolve, 100));
    await next.close();
    await looking;
    expect(next.problem()).toBeNull();
    expect(on.names().filter((name) => name.startsWith("."))).toEqual([]);
    // It was stopped, close did not wait for its end.
    if (wait < 2) expect(on.names()).not.toContain(day(next.time.now));
    // None begins any more.
    const before = on.names();
    next.time.now += 50 * DAY;
    await next.look();
    expect(on.names()).toEqual(before);
  }
}, 60_000);

test("when Specula stops, a copy that is under way stops too", async () => {
  const on = onDisk({ owner: false });
  let stopped = 0;
  let end = () => {};
  const ownCopies = daily(on, { write: () => ({ done: new Promise((resolve) => (end = resolve)), stop: async () => (stopped++, end()) }) });
  const { app } = await filledApp({ db: on.db, ownCopies });
  const looking = ownCopies.look();
  await app.close();
  expect(stopped).toBe(1);
  await looking;
  await ownCopies.look();
  expect([stopped, on.names()]).toEqual([1, []]);
});

test("two processes at once on one folder lose nothing that is good", async () => {
  const on = onDisk();
  const url = (name: string) => JSON.stringify(new URL(name, import.meta.url).href);
  const code = `import { openDb } from ${url("db.ts")}; import { createOwnCopies } from ${url("ownCopies.ts")};
    const db = openDb(${JSON.stringify(on.file)}); let now = ${MAY};
    const copies = createOwnCopies({ db, config: { dataDir: ${JSON.stringify(on.top)} }, clock: () => now, sessions: { change: (work) => work() }, live: { send() {} }, log: { add() {} }, disk: { looked: async () => {}, fits: () => ({ fits: true }) } });
    for (let i = 0; i < 12; i++, now += ${DAY}) await copies.look();
    await copies.close(); db.close();`;
  const ends = [0, 1].map(() => {
    const child = spawn(process.execPath, ["--input-type=module", "-e", code], { cwd: fileURLToPath(new URL(".", import.meta.url)), stdio: "ignore" });
    return new Promise((resolve) => child.once("close", resolve));
  });
  expect(await Promise.all(ends)).toEqual([0, 0]);
  // On Windows one can be kept from replacing what the other holds. Then the other's is there.
  const copies = daily(on);
  copies.time.now = MAY + 11 * DAY;
  await copies.look();
  expect(on.names()).toEqual([5, 6, 7, 8, 9, 10, 11].map((after) => day(MAY + after * DAY)));
  for (const name of on.names()) expect(() => checkCopy(look(join(on.copies, name)))).not.toThrow();
}, 60_000);

test("a copy without an owner or with a hole is none", () => {
  const empty = openDb(":memory:");
  expect(() => checkCopy(empty)).toThrow(CopyError);
  empty.exec(OWNER);
  expect(() => checkCopy(empty)).not.toThrow();

  const { db, copies } = onDisk();
  db.exec(MANY);
  const broken: [string, (path: string, size: number) => void][] = [
    ["hole", (path, size) => damage(path, size - 60_000, 40_000)],
    ["cut", (path, size) => truncateSync(path, Math.floor(size / 2 / 4096) * 4096)],
    ["other", (path, size) => damage(path, 0, size)],
  ];
  for (const [name, hurt] of broken) {
    writeCopy(db, copies, name, MAY);
    hurt(join(copies, name), statSync(join(copies, name)).size);
    expect(() => checkCopy(look(join(copies, name))), name).toThrow(expect.objectContaining({ problem: "broken" }));
  }
});
