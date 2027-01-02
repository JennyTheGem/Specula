import { chmodSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { expect, onTestFinished, test } from "vitest";
import { LEAST_MEMORY } from "../../shared/newServer.ts";
import { migrate, migrations, openDb } from "./db.ts";

const version = (db: ReturnType<typeof openDb>) => db.pragma("user_version", { simple: true });

const empty = () => new Database(":memory:");
/** An open database file in a folder of its own, gone after the test. */
function onDisk() {
  const folder = mkdtempSync(join(tmpdir(), "specula-db-"));
  const file = join(folder, "data", "specula.db");
  const open = () => {
    const db = openDb(file);
    onTestFinished(() => void db.close());
    return db;
  };
  onTestFinished(() => rmSync(folder, { recursive: true, force: true }));
  return { file, open };
}

test("runs only the new migrations", () => {
  const db = empty();
  migrate(db, ["CREATE TABLE a (id INTEGER)"]);
  migrate(db, ["CREATE TABLE a (id INTEGER)", "CREATE TABLE b (id INTEGER)"]);
  expect(version(db)).toBe(2);
  expect(db.prepare("SELECT count(*) FROM b").pluck().get()).toBe(0);
});

test("a failing migration changes nothing", () => {
  const db = empty();
  expect(() => migrate(db, ["CREATE TABLE a (id INTEGER)", "nonsense"])).toThrow();
  expect(version(db)).toBe(0);
  expect(db.prepare("SELECT count(*) FROM sqlite_master").pluck().get()).toBe(0);
});

test("a step that builds a table new keeps the rows that point to it", () => {
  const db = empty();
  const first = "CREATE TABLE a (id INTEGER PRIMARY KEY) STRICT; CREATE TABLE b (a INTEGER REFERENCES a (id) ON DELETE CASCADE) STRICT; INSERT INTO a VALUES (1); INSERT INTO b VALUES (1)";
  migrate(db, [first]);
  const rebuilt = "CREATE TABLE next (id INTEGER PRIMARY KEY, name TEXT) STRICT; INSERT INTO next SELECT id, 'x' FROM a; DROP TABLE a; ALTER TABLE next RENAME TO a";
  migrate(db, [first, rebuilt]);
  expect([version(db), all(db, "a"), all(db, "b")]).toEqual([2, 1, 1]);
  // Afterwards they are watched again.
  expect(() => db.exec("INSERT INTO b VALUES (7)")).toThrow(/constraint/);
  db.exec("DELETE FROM a");
  expect(all(db, "b")).toBe(0);
});

test("a step that leaves a row pointing to nothing changes nothing", () => {
  const db = empty();
  const first = "CREATE TABLE a (id INTEGER PRIMARY KEY) STRICT; CREATE TABLE b (a INTEGER REFERENCES a (id)) STRICT; INSERT INTO a VALUES (1); INSERT INTO b VALUES (1)";
  migrate(db, [first]);
  expect(() => migrate(db, [first, "DELETE FROM a"])).toThrow(/b points to a/);
  expect([version(db), all(db, "a"), db.pragma("foreign_keys", { simple: true })]).toEqual([1, 1, 1]);
});

test("servers from before get the loader of their version, and one without a line keeps everything but has none", () => {
  const db = empty();
  const at = migrations.findIndex((sql) => sql.includes("ADD COLUMN loader"));
  migrate(db, migrations.slice(0, at));
  const old = [["Fabric", "26.4.1"], ["Fabric", "1.20.1"], ["NeoForge", "1.21.11"], ["NeoForge", "1.20.1"], ["NeoForge", "26.4.1"], ["Forge", "1.21.11"], ["Forge", "1.20.1"], ["Forge", "26.4.1"], ["Vanilla", "26.4.1"]];
  for (const [type, version] of old) db.prepare("INSERT INTO servers (id, name, type, version, memory, createdAt) VALUES (?, 'One', ?, ?, 4, 7)").run(`${type} ${version}`, type, version);
  migrate(db, migrations);
  expect(db.prepare("SELECT type, version, loader, installer FROM servers ORDER BY rowid").raw().all()).toEqual([
    ["Fabric", "26.4.1", "0.20.1", "2.0.1"],
    ["Fabric", "1.20.1", "0.20.1", "2.0.1"],
    ["NeoForge", "1.21.11", "21.11.48", null],
    ["NeoForge", "1.20.1", "47.1.106", null],
    ["NeoForge", "26.4.1", null, null],
    ["Forge", "1.21.11", "61.2.7", null],
    ["Forge", "1.20.1", "47.4.32", null],
    ["Forge", "26.4.1", null, null],
    ["Vanilla", "26.4.1", null, null],
  ]);
  expect(db.prepare("SELECT count(*) FROM servers WHERE name = 'One' AND memory = 4 AND createdAt = 7 AND removedAt IS NULL").pluck().get()).toBe(old.length);
  expect(() => db.exec("UPDATE servers SET loader = ''")).toThrow(/constraint/);
});

test("links from before still ask, and only one of the team can let in at once", () => {
  const db = empty();
  const at = migrations.findIndex((sql) => sql.includes("ADD COLUMN direct"));
  migrate(db, migrations.slice(0, at));
  addAccount(db, "a", "mira");
  db.exec("INSERT INTO servers (id, name, type, version, memory, createdAt) VALUES ('survival', 'Survival', 'Fabric', '1.21.11', 4, 0)");
  db.exec("INSERT INTO joinLinks (tokenHash, server, createdAt, until, id, name, uses, used, note, maker) VALUES (randomblob(32), 'survival', 1, 9, 'team', 'Forum', 5, 2, 'required', 'a')");
  db.exec("INSERT INTO joinLinks (tokenHash, server, createdAt, until, guild, discordId, discordName, player) VALUES (randomblob(32), 'survival', 1, 9, '1', '2', 'mossy', 'Mossfox')");
  db.exec(`UPDATE joinLinks SET language = 'de' WHERE guild = '1';
    INSERT INTO bans (server, uuid, name, source, until) VALUES ('survival', '${"1".repeat(36)}', 'Mossfox', 'Rcon', 7);
    INSERT INTO banTries VALUES ('survival', '${"1".repeat(36)}', 'x');
    INSERT INTO joinRequests (server, uuid, name, discordId, discordName, language, at) VALUES ('survival', '${"2".repeat(36)}', 'TinkerTom', '3', 'tinker', 'de', 5);
    INSERT INTO playerMessages (server, discordId, uuid, name, accepted, language, at) VALUES ('survival', '4', '${"3".repeat(36)}', 'lena_baut', 1, 'de', 6)`);
  const rows = () => Object.fromEntries(["joinLinks", "bans", "banTries", "joinRequests", "playerMessages"].map((table) => [table, db.prepare<[], object>(`SELECT * FROM ${table} ORDER BY rowid`).all()]));
  const before = rows();
  // The one right before.
  expect(version(db)).toBe(at);
  migrate(db, migrations.slice(0, at + 1));
  expect(rows()).toEqual({ ...before, joinLinks: before.joinLinks.map((row) => ({ ...row, direct: 0 })) });
  for (const wrong of ["direct = 1 WHERE id IS NULL", "direct = 2", "direct = NULL"]) expect(() => db.exec(`UPDATE joinLinks SET ${wrong}`), wrong).toThrow(/constraint/i);
  db.exec("UPDATE joinLinks SET direct = 1 WHERE id = 'team'");
});

test("a server with less memory than one needs gets that much, and every other one keeps its own", () => {
  const db = empty();
  migrate(db, migrations.slice(0, migrations.findIndex((sql) => sql.startsWith("UPDATE servers SET memory"))));
  for (const memory of [1, 2, 7]) db.prepare("INSERT INTO servers (id, name, type, version, memory, createdAt) VALUES (?, 'One', 'Vanilla', '1.21.11', ?, 0)").run(`s${memory}`, memory);
  migrate(db, migrations);
  expect(db.prepare("SELECT id, memory FROM servers ORDER BY id").raw().all()).toEqual([["s1", LEAST_MEMORY], ["s2", 2], ["s7", 7]]);
});

test("a server from before is off and stays off, and no other state fits", () => {
  const db = empty();
  migrate(db, migrations.slice(0, migrations.findIndex((sql) => sql.includes("ADD COLUMN shouldRun"))));
  db.exec("INSERT INTO servers (id, name, type, version, memory, createdAt) VALUES ('one', 'One', 'Vanilla', '1.21.11', 2, 7)");
  migrate(db, migrations);
  expect(db.prepare("SELECT shouldRun, state, stateSince, trouble FROM servers").raw().get()).toEqual([0, "offline", null, null]);
  for (const wrong of ["state = 'paused'", "state = NULL", "shouldRun = 2"]) expect(() => db.exec(`UPDATE servers SET ${wrong}`)).toThrow(/constraint/);
});

test("a server from before starts again after a crash, and waits for no try", () => {
  const db = empty();
  migrate(db, migrations.slice(0, migrations.findIndex((sql) => sql.includes("ADD COLUMN restartAfterCrash"))));
  db.exec("INSERT INTO servers (id, name, type, version, memory, createdAt) VALUES ('one', 'One', 'Vanilla', '1.21.11', 2, 7)");
  migrate(db, migrations);
  expect(db.prepare("SELECT restartAfterCrash, crashTries, nextTryAt FROM servers").raw().get()).toEqual([1, 0, null]);
  for (const wrong of ["restartAfterCrash = 2", "restartAfterCrash = NULL", "crashTries = -1"]) expect(() => db.exec(`UPDATE servers SET ${wrong}`)).toThrow(/constraint/);
});

test("a server from before has no CPU limit, and one that runs meanwhile waits for no restart", () => {
  const db = empty();
  migrate(db, migrations.slice(0, migrations.findIndex((sql) => sql.includes("ADD COLUMN cpu"))));
  const add = db.prepare("INSERT INTO servers (id, name, type, version, memory, createdAt, ranWith) VALUES (?, 'One', 'Vanilla', '1.21.11', ?, 7, ?)");
  add.run("off", 2, null);
  add.run("on", 5, '{"game":{"pvp":true},"version":"1.21.11"}');
  migrate(db, migrations);
  expect(db.prepare("SELECT memory, cpu, ranWith FROM servers ORDER BY id").raw().all()).toEqual([[2, null, null], [5, null, '{"game":{"pvp":true},"version":"1.21.11","memory":5,"cpu":null}']]);
  for (const wrong of ["cpu = 0", "cpu = -1", "cpu = 1.5", "cpu = 'x'"]) expect(() => db.exec(`UPDATE servers SET ${wrong}`), wrong).toThrow(/constraint|cannot store/);
});

test("a server from before stops when the disk is nearly full", () => {
  const db = empty();
  migrate(db, migrations.slice(0, migrations.findIndex((sql) => sql.includes("ADD COLUMN stopOnLowDisk"))));
  db.exec("INSERT INTO servers (id, name, type, version, memory, createdAt) VALUES ('one', 'One', 'Vanilla', '1.21.11', 2, 7)");
  migrate(db, migrations);
  expect(db.prepare("SELECT stopOnLowDisk FROM servers").pluck().get()).toBe(1);
  for (const wrong of ["2", "NULL"]) expect(() => db.exec(`UPDATE servers SET stopOnLowDisk = ${wrong}`)).toThrow(/constraint/);
});

test("the table of roles is built new for admins of a server, with every row, the index and what it refuses", () => {
  const db = empty();
  const at = migrations.findIndex((sql) => sql.includes("newRoles"));
  migrate(db, migrations.slice(0, at));
  for (const [id, name] of [["a", "mira"], ["b", "jonas"], ["c", "adam"]]) addAccount(db, id, name);
  for (const id of ["survival", "creative", "old"]) db.prepare("INSERT INTO servers (id, name, type, version, memory, createdAt, removedAt) VALUES (?, ?, 'Vanilla', '1.21.11', 4, 0, ?)").run(id, id, id === "old" ? 1 : null);
  for (const row of [["b", "survival", "helper"], ["a", "survival", "moderator"], ["a", "creative", "helper"], ["c", "old", "moderator"]]) db.prepare("INSERT INTO roles VALUES (?, ?, ?)").run(...row);
  addSession(db, "s", "a");
  const give = (role: string) => () => db.prepare("INSERT INTO roles VALUES ('b', 'creative', ?)").run(role);
  expect(give("admin")).toThrow(/constraint/);
  const parts = () => [
    db.prepare("SELECT * FROM roles ORDER BY rowid").raw().all(),
    db.prepare("SELECT name FROM sqlite_master WHERE tbl_name = 'roles' ORDER BY name").pluck().all(),
    db.pragma("index_info(rolesByServer)"),
    db.pragma("foreign_key_list(roles)"),
    db.pragma("table_info(roles)"),
    db.pragma("table_list(roles)"),
    ["accounts", "servers", "sessions"].map((table) => all(db, table)),
  ];
  const before = parts();
  expect(before[0]).toHaveLength(4);
  migrate(db, migrations.slice(0, at + 1));
  expect(parts()).toEqual(before);
  give("admin")();
  for (const role of ["owner", "Admin", "", null]) expect(() => db.prepare("UPDATE roles SET role = ?").run(role), String(role)).toThrow(/constraint/);
  expect(give("helper")).toThrow(/constraint/);
  expect(() => db.exec("INSERT INTO roles VALUES ('nobody', 'survival', 'admin')")).toThrow(/constraint/);
  // They go with the account still.
  db.exec("DELETE FROM accounts WHERE id = 'b'");
  expect(db.prepare("SELECT DISTINCT account FROM roles ORDER BY account").pluck().all()).toEqual(["a", "c"]);
});

test("the column for other owners leaves every account of before as it is, and refuses one without admin", () => {
  const db = empty();
  const at = migrations.findIndex((sql) => sql.includes("ADD COLUMN coOwner"));
  migrate(db, migrations.slice(0, at));
  for (const [id, name] of [["a", "olivia"], ["b", "adam"], ["c", "mira"]]) addAccount(db, id, name, `hash-${id}`);
  // The main owner's own admin can be 0, an old one of someone else too.
  db.exec("INSERT INTO owner VALUES (1, 'a'); UPDATE accounts SET admin = 1, ownPassword = 1, minecraftName = 'Mossfox', minecraftUuid = '" + "1".repeat(36) + "' WHERE id = 'b'; INSERT INTO servers (id, name, type, version, memory, createdAt) VALUES ('survival', 'Survival', 'Vanilla', '1.21.11', 4, 0); INSERT INTO roles VALUES ('c', 'survival', 'admin')");
  addSession(db, "s", "b");
  const before = db.prepare<[], object>("SELECT * FROM accounts ORDER BY rowid").all();
  migrate(db, migrations.slice(0, at + 1));
  expect(db.prepare("SELECT * FROM accounts ORDER BY rowid").all()).toEqual(before.map((row) => ({ ...row, coOwner: 0 })));
  expect(["owner", "roles", "sessions"].map((table) => all(db, table))).toEqual([1, 1, 1]);
  for (const sql of ["UPDATE accounts SET coOwner = 1 WHERE id = 'c'", "UPDATE accounts SET coOwner = 1 WHERE id = 'a'", "UPDATE accounts SET coOwner = 2 WHERE id = 'b'", "UPDATE accounts SET coOwner = NULL"]) expect(() => db.exec(sql), sql).toThrow(/constraint/);
  db.exec("UPDATE accounts SET coOwner = 1 WHERE id = 'b'");
  // Neither the right alone nor another row for the main owner.
  expect(() => db.exec("UPDATE accounts SET admin = 0 WHERE id = 'b'")).toThrow(/constraint/);
  db.exec("UPDATE accounts SET admin = 0, coOwner = 0 WHERE id = 'b'");
});

test("the invite links of the team leave every row of before as it is, and an open request goes on without an answer page", () => {
  const db = empty();
  const at = migrations.findIndex((sql) => sql.includes("CREATE TABLE joinAnswers"));
  migrate(db, migrations.slice(0, at));
  addAccount(db, "a", "mira");
  addSession(db, "s", "a");
  const [fox, tom] = ["1".repeat(36), "2".repeat(36)];
  db.exec(`INSERT INTO servers (id, name, type, version, memory, createdAt) VALUES ('survival', 'Survival', 'Vanilla', '1.21.11', 4, 0);
    INSERT INTO roles VALUES ('a', 'survival', 'moderator');
    INSERT INTO settings VALUES ('survival', 'join', '{"links":false}');
    INSERT INTO joinLinks (tokenHash, server, guild, discordId, discordName, createdAt, until, used) VALUES (zeroblob(32), 'survival', '7', '1', 'mo.ss', 3, 9, 1), (randomblob(32), 'survival', '7', '2', 'tinker', 4, 10, 0);
    INSERT INTO joinRequests (server, uuid, name, discordId, discordName, note, at) VALUES ('survival', '${fox}', 'Mossfox', '1', 'mo.ss', 'Hi', 5);
    INSERT INTO whitelist VALUES ('survival', '${tom}', 'TinkerTom');
    INSERT INTO seenPlayers VALUES ('survival', '${tom}', 'TinkerTom', 1, 2);
    INSERT INTO discordNames VALUES ('survival', '${tom}', 'TinkerTom', '2', 'tinker');
    INSERT INTO declines VALUES ('survival', '3', 6)`);
  const tables = db.prepare<[], string>("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").pluck().all();
  const rows = () => Object.fromEntries(tables.map((table) => [table, db.prepare<[], object>(`SELECT * FROM ${table} ORDER BY rowid`).all()]));
  const before = rows();
  expect(before.joinLinks).toHaveLength(2);
  migrate(db, migrations.slice(0, at + 1));
  expect(rows()).toEqual({ ...before, joinLinks: before.joinLinks.map((row) => ({ ...row, id: null, name: null, uses: null, note: null, maker: null })) });
  expect([version(db), all(db, "joinAnswers")]).toEqual([at + 1, 0]);
  db.exec("INSERT INTO joinLinks (tokenHash, server, createdAt, id, name, note, maker) VALUES (randomblob(32), 'survival', 0, 'l1', '', 'off', 'a')");
});

test("refuses a database from a newer Specula", () => {
  const db = empty();
  db.pragma("user_version = 5");
  expect(() => migrate(db, [])).toThrow(/Update Specula/);
});

test("every open sets what keeps the data safe, and finds what was there", () => {
  const { open } = onDisk();
  const settings = (db: ReturnType<typeof openDb>) => ["journal_mode", "foreign_keys", "synchronous", "secure_delete"].map((name) => db.pragma(name, { simple: true }));
  const first = open();
  const steps = version(first);
  expect(settings(first)).toEqual(["wal", 1, 2, 1]);
  addAccount(first, "a", "mira");
  first.close();
  const again = open();
  expect([settings(again), version(again), again.prepare("SELECT name FROM accounts").pluck().all()]).toEqual([["wal", 1, 2, 1], steps, ["mira"]]);
});

test.skipIf(process.platform === "win32")("nobody else may read the files, also ones that were open to all", () => {
  const { file, open } = onDisk();
  const rights = () => [file, `${file}-wal`, `${file}-shm`].map((each) => (statSync(each).mode & 0o777).toString(8));
  const db = open();
  addAccount(db, "a", "mira");
  expect(rights()).toEqual(["600", "600", "600"]);
  // As after a crash of an older version: all three are still there.
  for (const each of [file, `${file}-wal`, `${file}-shm`]) chmodSync(each, 0o644);
  open();
  expect(rights()).toEqual(["600", "600", "600"]);
});

test("a deleted text is not in the file any more", () => {
  const { file, open } = onDisk();
  const db = open();
  addAccount(db, "a", "mira", "a-hash-to-find");
  db.pragma("wal_checkpoint(TRUNCATE)");
  expect(readFileSync(file, "latin1")).toContain("a-hash-to-find");
  db.exec("DELETE FROM accounts");
  db.pragma("wal_checkpoint(TRUNCATE)");
  expect(readFileSync(file, "latin1")).not.toContain("a-hash-to-find");
});

test("a file that is no database stops the start and stays as it is", () => {
  const { file, open } = onDisk();
  open().close();
  writeFileSync(file, "something else, long enough to be looked at as a database".repeat(20));
  expect(open).toThrow(/not a database/);
  expect(readFileSync(file, "utf8")).toContain("something else");
});

type Db = ReturnType<typeof openDb>;
const addAccount = (db: Db, id: string, name: string, hash = "x") => db.prepare("INSERT INTO accounts (id, name, hash, admin, ownPassword, createdAt) VALUES (?, ?, ?, 0, 0, 0)").run(id, name, hash);
const addSession = (db: Db, id: string, account: string, token = Buffer.alloc(32, id)) => db.prepare("INSERT INTO sessions VALUES (?, ?, ?, 0, 0, 0, '192.0.2.1', NULL, NULL)").run(id, token, account);
/** Needs the session of-<account>. */
function addTwoFactor(db: Db, account: string) {
  db.prepare("INSERT INTO twoFactor VALUES (?, 0)").run(account);
  db.prepare("INSERT INTO recoveryCodes VALUES (?, ?)").run(account, Buffer.alloc(32));
  db.prepare("INSERT INTO twoFactorSetups VALUES (?, ?, 0)").run(account, `of-${account}`);
  db.prepare("INSERT INTO tickets VALUES (?, ?, 'x', 0, 0)").run(Buffer.alloc(32, account), account);
  for (const purpose of ["botToken", `twoFactor ${account}`, `twoFactorSetup ${account}`]) db.prepare("INSERT OR IGNORE INTO secrets VALUES (?, x'00')").run(purpose);
}
const purposes = (db: Db) => db.prepare("SELECT purpose FROM secrets ORDER BY purpose").pluck().all();
const all = (db: Db, table: string) => db.prepare(`SELECT count(*) FROM ${table}`).pluck().get();

function filled() {
  const db = openDb(":memory:");
  addAccount(db, "a", "mira");
  addAccount(db, "b", "jonas");
  db.exec("INSERT INTO owner VALUES (1, 'a'); INSERT INTO servers (id, name, type, version, memory, createdAt, removedAt) VALUES ('survival', 'Survival', 'Fabric', '1.21.11', 4, 0, NULL)");
  return db;
}

test("the database itself refuses what must never be", () => {
  const db = filled();
  const refused = (sql: string) => expect(() => db.exec(sql), sql).toThrow(/constraint|cannot store/);
  for (const name of ["MIRA", "ab", "a".repeat(33), "mir\u0430", "mira ", "mi'ra", "mira\n", "mira\0", "mira\0<b>"]) expect(() => addAccount(db, "c", name), name).toThrow(/constraint/);
  refused("INSERT INTO owner VALUES (2, 'b')");
  refused("INSERT INTO owner VALUES (1, 'b')");
  refused("UPDATE owner SET account = 'nobody'");
  refused("DELETE FROM accounts WHERE id = 'a'");
  refused("UPDATE accounts SET admin = 2");
  refused("UPDATE accounts SET admin = 'true'");
  refused("UPDATE accounts SET ownPassword = NULL");
  refused("INSERT INTO roles VALUES ('b', 'survival', 'owner')");
  refused("INSERT INTO roles VALUES ('b', 'nowhere', 'helper')");
  refused("INSERT INTO roles VALUES ('nobody', 'survival', 'helper')");
  const player = (id: string, name: string | null, uuid: string | null) => db.prepare("UPDATE accounts SET minecraftName = ?, minecraftUuid = ? WHERE id = ?").run(name, uuid, id);
  const [one, two] = ["1".repeat(36), "2".repeat(36)];
  for (const [name, uuid] of [["Mossfox", null], [null, one], ["ab", one], ["a".repeat(17), one], ["Moss-fox", one], ["Mossfox\0", one], ["Mossfox", "1"]]) expect(() => player("a", name, uuid), `${name} ${uuid}`).toThrow(/constraint/);
  player("a", "Mossfox", one);
  expect(() => player("b", "MOSSFOX", two)).toThrow(/constraint/);
  expect(() => player("b", "Birkenrinde", one)).toThrow(/constraint/);
  player("a", null, null);
  player("b", "MOSSFOX", one);
  expect(() => addSession(db, "s", "nobody")).toThrow(/constraint/);
  expect(() => addSession(db, "s", "b", Buffer.alloc(31))).toThrow(/constraint/);
  addSession(db, "s", "b");
  expect(() => addSession(db, "t", "b", Buffer.alloc(32, "s"))).toThrow(/constraint/);
});

test("a removed account takes its roles, sessions and known browsers along, and nobody else's", () => {
  const db = filled();
  for (const account of ["a", "b"]) {
    db.prepare("INSERT INTO roles VALUES (?, 'survival', 'helper')").run(account);
    addSession(db, `of-${account}`, account, Buffer.alloc(32, account));
    db.prepare("INSERT INTO knownBrowsers VALUES (?, ?, 0)").run(Buffer.alloc(32), account);
    addTwoFactor(db, account);
  }
  db.exec("DELETE FROM accounts WHERE id = 'b'");
  expect(["accounts", "roles", "sessions", "knownBrowsers", "twoFactor", "recoveryCodes", "twoFactorSetups", "tickets"].map((table) => all(db, table))).toEqual(Array(8).fill(1));
  expect(purposes(db)).toEqual(["botToken", "twoFactor a", "twoFactorSetup a"]);
});

test("a secret of two-factor goes with what it belongs to, and a secret that goes turns nothing off", () => {
  const db = filled();
  for (const account of ["a", "b"]) {
    addSession(db, `of-${account}`, account, Buffer.alloc(32, account));
    addTwoFactor(db, account);
  }
  db.exec("DELETE FROM sessions WHERE account = 'a'");
  expect(purposes(db)).toEqual(["botToken", "twoFactor a", "twoFactor b", "twoFactorSetup b"]);
  db.exec("DELETE FROM twoFactor WHERE account = 'b'");
  expect(purposes(db)).toEqual(["botToken", "twoFactor a", "twoFactorSetup b"]);
  db.exec("DELETE FROM secrets");
  expect([all(db, "twoFactor"), all(db, "recoveryCodes")]).toEqual([1, 1]);
});
