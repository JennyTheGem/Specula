import { spawn } from "node:child_process";
import { existsSync, mkdirSync, openSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync, writeSync, closeSync } from "node:fs";
import { join } from "node:path";
import Database from "better-sqlite3";
import { expect, onTestFinished, test } from "vitest";
import { StartError } from "./config.ts";
import { holdDataFolder } from "./dataFolder.ts";
import { migrate, migrations, openDb, type Db } from "./db.ts";
import { forgetServer } from "./forgetServer.ts";
import { planOf } from "./maintenance.ts";
import { BEFORE_UPDATE, COPY_FOLDER, IN_COPY, writeCopy } from "./ownCopies.ts";
import { putBack, readCopy, readLists, type Step } from "./restoreOwn.ts";
import { QUICK } from "./testGame.ts";
import { pretend } from "./testHelper.ts";
import { testFolder, testParts } from "./testParts.ts";

const AT = Date.UTC(2027, 0, 2, 10, 30, 5);
const KEPT = "specula-kept-2027-01-02-103005";
const uuid = (n: number) => `${String(n).repeat(8)}-0000-4000-8000-000000000000`;
type Player = { uuid: string; name: string };
const [fox, tom, lena] = [["Mossfox", 1], ["TinkerTom", 2], ["lena_baut", 3]].map(([name, n]): Player => ({ uuid: uuid(n as number), name: name as string }));
const SETUP = `INSERT INTO accounts (id, name, hash, admin, ownPassword, createdAt) VALUES ('o', 'olivia', 'x', 0, 1, 0); INSERT INTO owner VALUES (1, 'o');
  INSERT INTO servers (id, name, type, version, memory, createdAt, shouldRun, crashTries, nextTryAt, state) VALUES ('survival', 'Survival', 'Vanilla', '1.21.11', 4, 0, 1, 2, 5, 'crashed')`;

/** A data folder with Specula's database, a server and its whitelist.json. */
function there() {
  const top = testFolder();
  const file = join(top, "specula.db");
  const list = join(top, "servers", "survival", "whitelist.json");
  mkdirSync(join(list, ".."), { recursive: true });
  const change = (sql: string) => {
    const db = openDb(file);
    db.exec(sql);
    db.close();
  };
  change(SETUP);
  const copy = (name = "one.db") => {
    const db = openDb(file);
    writeCopy(db, join(top, COPY_FOLDER), name, AT);
    db.close();
    return join(top, COPY_FOLDER, name);
  };
  const restore = (path: string, step?: (at: Step) => void) => putBack(readCopy(path, file), readLists(file), file, AT, step);
  const see = <T>(work: (db: Db) => T, path = file) => {
    const db = new Database(path, { readonly: true });
    try {
      return work(db);
    } finally {
      db.close();
    }
  };
  const nameIn = (path = file) => see((db) => db.prepare("SELECT name FROM accounts WHERE id = 'o'").pluck().get(), path);
  /** The file the game has, and after a look of Specula also the saved one. */
  const inFile = () => (JSON.parse(readFileSync(list, "utf8")) as Player[]).map(({ name }) => name).sort();
  const look = async () => {
    const db = openDb(file);
    const parts = testParts({ db, config: { dataDir: top } });
    await parts.whitelist.look("survival");
    const saved = db.prepare("SELECT name FROM whitelist ORDER BY name").pluck().all();
    const plan = planOf(db, "survival");
    await parts.live.close();
    db.close();
    return { file: inFile(), saved, isOn: plan.since !== null, holds: plan.holds };
  };
  const write = (...players: Player[]) => writeFileSync(list, JSON.stringify(players));
  return { top, file, change, copy, restore, see, nameIn, look, write, names: () => readdirSync(top).filter((name) => name.includes("specula")).sort() };
}
const listed = (...players: Player[]) => `DELETE FROM whitelist; ${players.map((one) => `INSERT INTO whitelist VALUES ('survival', '${one.uuid}', '${one.name}')`).join(";")}`;
const ON = `INSERT OR REPLACE INTO maintenance VALUES ('survival', 5, 5, 'Back soon', '[{"uuid":"${lena.uuid}","name":"lena_baut"}]', 1)`;
/** The first page, as a broken disk would leave it. */
function breakIt(file: string) {
  const handle = openSync(file, "r+");
  writeSync(handle, Buffer.alloc(4096, 7), 0, 4096, 0);
  closeSync(handle);
}
/** Only the first page of this table. */
function breakTable(file: string, table: string) {
  const db = openDb(file);
  const page = db.prepare<[string], number>("SELECT rootpage FROM sqlite_master WHERE name = ?").pluck().get(table)!;
  db.pragma("journal_mode = DELETE");
  db.close();
  const handle = openSync(file, "r+");
  writeSync(handle, Buffer.alloc(4096, 7), 0, 4096, (page - 1) * 4096);
  closeSync(handle);
}
/** As if the disk had lost it. */
const putAway = (top: string) => readdirSync(top).filter((name) => name.startsWith("specula.db")).forEach((name) => rmSync(join(top, name)));

test("a copy from before maintenance, put back while it is on: it stays on, and the guests never become the whitelist", async () => {
  const { copy, change, write, restore, look } = there();
  change(listed(fox));
  const path = copy();
  change(`${listed(fox, tom)}; ${ON}`);
  write(lena);
  restore(path);
  expect(await look()).toEqual({ file: ["lena_baut"], saved: ["Mossfox", "TinkerTom"], isOn: true, holds: true });
});

test("a copy from during maintenance, put back after it: it is off, nobody is shut out, and whoever was taken off stays off", async () => {
  const { copy, change, write, restore, look } = there();
  change(`${listed(fox, tom)}; ${ON}`);
  const path = copy();
  change(`${listed(fox, lena)}; UPDATE maintenance SET since = NULL, holds = 0`);
  write(fox, lena);
  restore(path);
  expect(await look()).toEqual({ file: ["Mossfox", "lena_baut"], saved: ["lena_baut", "Mossfox"], isOn: false, holds: false });
  // Also with an empty file, which says nothing: the old list would come back from the copy.
  change(listed());
  write();
  restore(path);
  expect(await look()).toMatchObject({ file: [], saved: [] });
});

test("a broken present database, one that is gone and one that does not know the server: the whitelist of the copy goes into the game once", async () => {
  for (const how of ["broken", "gone", "new"]) {
    const { copy, change, write, restore, look, file, top } = there();
    change(listed(fox, tom));
    const path = copy();
    change(ON);
    write(lena);
    if (how === "broken") breakIt(file);
    else putAway(top);
    if (how === "new") openDb(file).close();
    restore(path);
    expect([how, await look()]).toEqual([how, { file: ["Mossfox", "TinkerTom"], saved: ["Mossfox", "TinkerTom"], isOn: false, holds: false }]);
    // Once: from now on the file counts again.
    write(fox);
    expect(await look()).toMatchObject({ file: ["Mossfox"], saved: ["Mossfox"] });
  }
});

test("damage that is not in the lists: they can still be read, so they count", () => {
  const { file, change } = there();
  change(`${listed(fox)}; ${ON}; WITH RECURSIVE n (i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 5000) INSERT INTO activity (at, kind, name, details) SELECT i, 'setUp', 'olivia', '{}' FROM n`);
  const handle = openSync(file, "r+");
  writeSync(handle, Buffer.alloc(20_000, 7), 0, 20_000, statSync(file).size - 60_000);
  closeSync(handle);
  const lists = readLists(file)!;
  expect([lists.rows.get("whitelist"), lists.rows.get("maintenance")?.length]).toEqual([[{ server: "survival", ...fox }], 1]);
});

test("bans, operators and a ban that is under way are those of today", () => {
  const { copy, change, restore, see } = there();
  const ban = (one: Player, until: number | null) => `INSERT INTO bans (server, uuid, name, source, created, until) VALUES ('survival', '${one.uuid}', '${one.name}', 'Rcon', 0, ${until})`;
  change(`${ban(fox, null)}; INSERT INTO operators VALUES ('survival', '${fox.uuid}', 'Mossfox'); INSERT INTO banTries VALUES ('survival', 'old', 'x')`);
  const path = copy();
  change(`DELETE FROM bans; DELETE FROM operators; DELETE FROM banTries; ${ban(tom, 99)}; INSERT INTO operators VALUES ('survival', '${lena.uuid}', 'lena_baut'); INSERT INTO banTries VALUES ('survival', 'new', 'x')`);
  restore(path);
  const all = (sql: string) => see((db) => db.prepare(sql).raw().all());
  expect([all("SELECT name, until FROM bans"), all("SELECT name FROM operators"), all("SELECT uuid FROM banTries")]).toEqual([[["TinkerTom", 99]], [["lena_baut"]], [["new"]]]);
  expect(all("SELECT uuid FROM skins ORDER BY uuid")).toEqual([[tom.uuid], [lena.uuid]]);
});

test("nothing opens a door also in a file from elsewhere that still has them, no server starts, and the log says it", () => {
  const { file, top, change, restore, see } = there();
  change(`INSERT INTO sessions VALUES ('1', randomblob(32), 'o', 0, 0, 0, '192.0.2.1', NULL, NULL); INSERT INTO knownBrowsers VALUES (randomblob(32), 'o', 0); INSERT INTO tickets VALUES (randomblob(32), 'o', 'x', 0, 0);
    INSERT INTO joinLinks (tokenHash, server, createdAt, id, name, note, maker) VALUES (randomblob(32), 'survival', 0, 'l', 'Friends', 'off', 'o'); INSERT INTO joinAnswers VALUES (randomblob(32), 'survival', 1, 'u', 'Mossfox', NULL, 0);
    INSERT INTO playerMessages (server, discordId, uuid, name, accepted, language, at) VALUES ('survival', '2', 'u', 'Mossfox', 1, 'en', 0)`);
  // A plain copy of the file, as someone makes by hand.
  const path = join(top, "by-hand.db");
  writeFileSync(path, readFileSync(file));
  const before = readFileSync(path);
  restore(path);
  const full = Object.entries(IN_COPY).filter(([table, what]) => what !== "keep" && see((db) => db.prepare(`SELECT count(*) FROM ${table}`).pluck().get()) !== 0);
  expect(full).toEqual([]);
  expect(see((db) => [db.prepare("SELECT shouldRun, crashTries, nextTryAt FROM servers").raw().all(), db.prepare("SELECT at, kind, name FROM activity").raw().all()])).toEqual([[[0, 0, null]], [[AT, "ownCopyPutBack", "script"]]]);
  expect(readFileSync(path).equals(before)).toBe(true);
  expect(readdirSync(top)).not.toContain("by-hand.db-wal");
});

test("the next start of Specula starts no server, and stops one that still runs", async () => {
  const { top, file, change, copy, restore } = there();
  change("UPDATE servers SET state = 'online', nextTryAt = NULL, port = 25565; INSERT INTO servers (id, name, type, version, memory, createdAt, shouldRun, crashTries, nextTryAt, state) VALUES ('creative', 'Creative', 'Vanilla', '1.21.11', 4, 0, 1, 1, 5, 'crashed')");
  const path = copy();
  for (const isBack of [false, true]) {
    if (isBack) restore(path);
    const docker = pretend({ survival: isBack, creative: false });
    const db = openDb(file);
    const { control, live } = testParts({ db, config: { dataDir: top }, docker: { ...QUICK, helper: docker.helper, say() {} } });
    void control.begin();
    const calls = () => docker.asked.filter((what) => !/^(list|state|logs)\b/.test(what));
    // Without putting it back they would come: so this looks at the right place.
    await expect.poll(calls).not.toEqual([]);
    await new Promise((resolve) => setTimeout(resolve, 300));
    if (isBack) expect([calls(), docker.there.get("survival")]).toEqual([["stop survival"], false]);
    control.close();
    await live.close();
    db.close();
  }
});

const STEPS: Step[] = ["written", "free", "kept", "aside", "placed"];

test("cut at any step by a crash there is always a whole database, and the next try works", async () => {
  for (const at of STEPS) {
    const { top, copy, change, restore, nameIn, file } = there();
    change("UPDATE accounts SET name = 'copied'");
    const path = copy();
    change("UPDATE accounts SET name = 'present'");
    const url = JSON.stringify(new URL("restoreOwn.ts", import.meta.url).href);
    const code = `import { putBack, readCopy, readLists } from ${url}; const [path, file] = ${JSON.stringify([path, file])};
      putBack(readCopy(path, file), readLists(file), file, ${AT}, (at) => { if (at === "${at}") process.kill(process.pid, "SIGKILL"); });`;
    const child = spawn(process.execPath, ["--input-type=module", "-e", code], { stdio: ["ignore", "ignore", "pipe"] });
    let said = "";
    child.stderr.on("data", (text) => (said += text));
    const end = await new Promise((resolve) => child.once("close", (code, signal) => resolve(code === 0 ? "ended by itself" : (signal ?? code))));
    expect([at, end, said]).toEqual([at, process.platform === "win32" ? 1 : "SIGKILL", ""]);
    // As a start of Specula finds it.
    openDb(file).close();
    expect([at, nameIn()]).toEqual([at, at === "placed" ? "copied" : "present"]);
    restore(path);
    expect([at, nameIn(), nameIn(join(top, `${KEPT}${["written", "free"].includes(at) ? "" : "-2"}.db`))]).toEqual([at, "copied", at === "placed" ? "copied" : "present"]);
  }
}, 60_000);

test("when the disk is full or says no at any step, all is as before, byte for byte", () => {
  for (const isBroken of [false, true])
    for (const at of STEPS.slice(0, -1)) {
      const { top, copy, restore, nameIn, file, names } = there();
      const path = copy();
      const db = openDb(file);
      db.exec("UPDATE accounts SET name = 'present'");
      // As after a crash: the change is only in the second file.
      const [main, wal] = [readFileSync(file), readFileSync(`${file}-wal`)];
      db.close();
      writeFileSync(file, main);
      if (isBroken) breakIt(file);
      writeFileSync(`${file}-wal`, wal);
      const before = [names(), readFileSync(file).toString("latin1"), readFileSync(`${file}-wal`).toString("latin1")];
      const full = () => restore(path, (now) => {
        if (now === at) throw Object.assign(new Error("no space left"), { code: "ENOSPC" });
      });
      expect(full).toThrow("no space left");
      if (isBroken || at === "written") expect([names(), readFileSync(file).toString("latin1"), readFileSync(`${file}-wal`).toString("latin1")]).toEqual(before);
      // By then the second file is taken in.
      else expect([names(), nameIn()]).toEqual([["specula.db"], "present"]);
      expect(readdirSync(top).filter((name) => name.startsWith("."))).toEqual([]);
    }
});

test("a broken present database goes aside with its second files, so that the new one never takes them in", () => {
  const { top, copy, restore, nameIn, file, names } = there();
  const path = copy();
  breakIt(file);
  for (const end of ["-wal", "-shm", "-journal"]) writeFileSync(`${file}${end}`, `old${end}`);
  expect(restore(path)).toBe(join(top, `${KEPT}.db`));
  expect(names()).toEqual(["specula.db", `${KEPT}.db`, `${KEPT}.db-journal`, `${KEPT}.db-shm`, `${KEPT}.db-wal`].sort());
  expect([nameIn(), readFileSync(join(top, `${KEPT}.db-wal`), "utf8")]).toEqual(["olivia", "old-wal"]);
});

test("a kept one is never written over, and can be put back itself", () => {
  const { top, copy, change, restore, nameIn, names } = there();
  const path = copy();
  change("UPDATE accounts SET name = 'present'");
  const kept = restore(path)!;
  const bytes = readFileSync(kept);
  expect(restore(path)).toBe(join(top, `${KEPT}-2.db`));
  expect(readFileSync(kept).equals(bytes)).toBe(true);
  expect(nameIn()).toBe("olivia");
  restore(kept);
  expect([nameIn(), names()]).toEqual(["present", [`${KEPT}-2.db`, `${KEPT}-3.db`, `${KEPT}.db`, "specula.db"]]);
});

test("without a present database there is nothing to keep", () => {
  const { top, copy, restore, nameIn, names } = there();
  const path = copy();
  putAway(top);
  expect([restore(path), nameIn(), names()]).toEqual([null, "olivia", ["specula.db"]]);
});

test("copies of every older version are updated, and the one from before the update stays", () => {
  const { top, file, nameIn } = there();
  const path = join(top, COPY_FOLDER, BEFORE_UPDATE);
  mkdirSync(join(top, COPY_FOLDER), { recursive: true });
  for (let version = 1; version < migrations.length; version++) {
    const old = new Database(":memory:");
    migrate(old, migrations.slice(0, version));
    old.exec("INSERT INTO accounts (id, name, hash, admin, ownPassword, createdAt) VALUES ('o', 'older', 'x', 1, 1, 0); INSERT INTO owner VALUES (1, 'o')");
    writeFileSync(path, old.serialize());
    old.close();
    const bytes = readFileSync(path);
    putBack(readCopy(path, file), readLists(file), file, AT + version * 1000);
    openDb(file).close();
    expect([version, nameIn(), readFileSync(path).equals(bytes)]).toEqual([version, "older", true]);
  }
}, 60_000);

test("a copy from before there were whitelists empties none", async () => {
  const { top, file, look, write, restore } = there();
  const at = migrations.findIndex((sql) => sql.includes("CREATE TABLE whitelist"));
  const old = new Database(":memory:");
  migrate(old, migrations.slice(0, at));
  old.exec("INSERT INTO accounts (id, name, hash, admin, ownPassword, createdAt) VALUES ('o', 'older', 'x', 1, 1, 0); INSERT INTO owner VALUES (1, 'o'); INSERT INTO servers (id, name, type, version, memory, createdAt) VALUES ('survival', 'Survival', 'Vanilla', '1.21.11', 4, 0)");
  const path = join(top, "old.db");
  writeFileSync(path, old.serialize());
  old.close();
  breakIt(file);
  write(fox);
  restore(path);
  expect(await look()).toMatchObject({ file: ["Mossfox"], saved: ["Mossfox"], holds: false });
});

test("any number of Speculas hold the folder, restore-own only alone, and a start meanwhile says so", () => {
  const top = testFolder();
  const held = [holdDataFolder(top), holdDataFolder(top)];
  onTestFinished(() => held.forEach((one) => one.close()));
  expect(() => holdDataFolder(top, true)).toThrow(/^Specula still runs/);
  held[0].close();
  expect(() => holdDataFolder(top, true)).toThrow(StartError);
  held[1].close();
  held.push(holdDataFolder(top, true));
  expect(() => holdDataFolder(top)).toThrow("is being put back right now");
  expect(existsSync(join(top, "specula.lock"))).toBe(true);
});

test.skipIf(process.platform === "win32")("nobody else may read the new one or the kept one", () => {
  const { copy, restore, file } = there();
  const kept = restore(copy())!;
  expect([file, kept].map((each) => (statSync(each).mode & 0o777).toString(8))).toEqual(["600", "600"]);
});

test("only one list of today is damaged: the others still count, and nobody who was taken off comes back", async () => {
  for (const table of ["bans", "operators", "banTries"]) {
    const { copy, change, write, restore, look, see, file } = there();
    change(`${listed(fox, tom)}; INSERT INTO bans (server, uuid, name, source, created) VALUES ('survival', '${lena.uuid}', 'lena_baut', 'Rcon', 0)`);
    const path = copy();
    change(`${listed(fox)}; DELETE FROM bans`);
    write(fox);
    breakTable(file, table);
    restore(path);
    // Until the next look at the game's file the bans of the copy keep people out.
    expect([table, see((db) => db.prepare("SELECT name FROM bans").pluck().all())]).toEqual([table, table === "bans" ? ["lena_baut"] : []]);
    expect([table, await look()]).toEqual([table, { file: ["Mossfox"], saved: ["Mossfox"], isOn: false, holds: false }]);
  }
  for (const table of ["servers", "maintenance", "whitelist"]) {
    const { file, change } = there();
    change(listed(fox));
    breakTable(file, table);
    expect([table, readLists(file)]).toEqual([table, null]);
  }
});

test("a server that was removed since is back with the lists in its folder, never with those of the copy", async () => {
  for (const inFolder of [[fox], []]) {
    const { copy, change, write, restore, look, file } = there();
    change(`${listed(fox, tom)}; ${ON}`);
    const path = copy();
    change(`${listed(fox)}; DELETE FROM maintenance`);
    write(...inFolder);
    const db = openDb(file);
    forgetServer(db, "survival", 9);
    db.close();
    restore(path);
    const names = inFolder.map(({ name }) => name);
    expect(await look()).toEqual({ file: names, saved: names, isOn: false, holds: false });
  }
});

test("when one of the files cannot be kept, nothing of the try is left, however often", () => {
  const { top, copy, restore, file, names } = there();
  const path = copy();
  breakIt(file);
  // Neither a second name nor a copy works for a folder.
  mkdirSync(`${file}-journal`);
  const before = [names(), readFileSync(file).toString("latin1")];
  for (let times = 0; times < 2; times++) {
    expect(() => restore(path)).toThrow();
    expect([names(), readFileSync(file).toString("latin1"), readdirSync(top).filter((name) => name.startsWith("."))]).toEqual([...before, []]);
  }
});

test("a copy with anything that Specula did not make is refused", () => {
  const { copy, restore, nameIn } = there();
  const SESSION = "BEGIN INSERT INTO sessions VALUES ('evil', zeroblob(32), 'o', 0, 0, 0, '192.0.2.9', NULL, NULL); END";
  for (const [i, sql] of [
    `CREATE TRIGGER quiet AFTER INSERT ON activity ${SESSION}`,
    `CREATE TRIGGER sqliteXquiet AFTER INSERT ON activity ${SESSION}`,
    "PRAGMA writable_schema = ON; INSERT INTO sqlite_master VALUES ('trigger', 'sqlite_quiet', 'activity', 0, 'CREATE TRIGGER sqlite_quiet AFTER INSERT ON activity BEGIN DELETE FROM activity; END')",
    "CREATE VIEW more AS SELECT 1",
    "PRAGMA writable_schema = ON; UPDATE sqlite_master SET sql = replace(sql, 'length(name) BETWEEN 3 AND 32', '1') WHERE name = 'accounts'",
  ].entries()) {
    const path = copy(`${i}.db`);
    const db = new Database(path);
    db.unsafeMode();
    db.exec(sql);
    db.close();
    expect(() => restore(path)).toThrow(`Someone changed ${i}.db: it has parts that Specula did not make`);
  }
  expect(nameIn()).toBe("olivia");
});

test("the update of an older copy leaves no second trace of what it moved", () => {
  const { top, file } = there();
  const at = migrations.findIndex((sql) => sql.includes("DROP TABLE roles"));
  const old = new Database(":memory:");
  migrate(old, migrations.slice(0, at));
  old.exec("INSERT INTO accounts (id, name, hash, admin, ownPassword, createdAt) VALUES ('o', 'older', 'x', 1, 1, 0), ('traceable', 'mira', 'x', 0, 1, 0); INSERT INTO owner VALUES (1, 'o'); INSERT INTO servers (id, name, type, version, memory, createdAt) VALUES ('survival', 'Survival', 'Vanilla', '1.21.11', 4, 0); INSERT INTO roles VALUES ('traceable', 'survival', 'helper')");
  const path = join(top, "old.db");
  writeFileSync(path, old.serialize());
  old.close();
  const { db } = readCopy(path, file);
  const traces = () => db.serialize().toString("latin1").split("traceable").length - 1;
  const left = traces();
  db.exec("VACUUM");
  expect(left).toBe(traces());
  db.close();
});
