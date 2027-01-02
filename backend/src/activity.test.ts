import { copyFileSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, onTestFinished, test } from "vitest";
import { GROUP_OF, type Activity, type ActivityKind, type ActivityPage, type By, type Deed } from "../../shared/activity.ts";
import { createActivityLog } from "./activity.ts";
import { openDb } from "./db.ts";
import { browser, filledApp } from "./testAccounts.ts";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const mira = { id: "m", name: "mira" };
const adam = { id: "a", name: "adam" };

type Row = { id: number; at: number; kind: string; account: string | null; name: string; server: string | null; serverName: string | null; details: string; count: number | null };

/** A log with a clock to move. */
function filled(db = openDb(":memory:")) {
  const time = { now: Date.UTC(2026, 11, 27) };
  db.exec("INSERT INTO servers (id, name, type, version, memory, createdAt, removedAt) VALUES ('survival', 'Survival', 'Fabric', '1.21.11', 4, 0, NULL)");
  const rows = () => db.prepare<[], Row>("SELECT * FROM activity ORDER BY id").all();
  return { db, time, log: createActivityLog(db, () => time.now), rows };
}

const DEEDS: Deed[] = [
  ...(["setUp", "signIn", "signOut", "signInFailed", "passwordWrong", "triedTooOften", "otherSessionsEnded", "everyoneSignedOut", "passwordChanged", "minecraftNameRemoved", "playerForgotten", "serverAdded", "serverRemoved", "containerRemoved", "ownCopyFailed", "started", "startFailed", "restarted", "crashed", "staysDown", "maintenanceOff", "backupMade", "discordTokenSet", "discordTokenReplaced", "discordTokenRemoved"] as const).map((kind) => ({ kind })),
  ...(["codeMissing", "ownCopyPutBack", "diskKeptOff", "twoFactorOn", "twoFactorAgain", "twoFactorOff", "recoveryCodesMade", "recoveryCodeUsed"] as const).map((kind) => ({ kind })),
  { kind: "stopped", unclean: true },
  { kind: "diskStopped", unclean: true },
  { kind: "diskStop", on: true },
  { kind: "sessionEnded", browser: "Edge", system: null },
  ...(["accountRemoved", "handedOver", "ownerGiven", "ownerTaken", "ownerGivenUp", "twoFactorReset"] as const).map((kind) => ({ kind, account: "jonas" })),
  { kind: "accountAdded", account: "jonas", role: { admin: 1, moderator: 1, helper: 0 } },
  { kind: "accountChanged", account: "jonas", parts: ["role", "password"], role: "admin" },
  { kind: "countdownPlanned", action: "stop", seconds: 60 },
  { kind: "countdownCancelled", action: "stop" },
  { kind: "crashRestart", on: false },
  { kind: "callSwitched", call: "skins", on: false },
  { kind: "maintenanceOn", kicked: 2 },
  { kind: "maintenanceChanged", kicked: 0 },
  { kind: "settingsSaved", tabs: ["general"] },
  ...(["unbanned", "banEnded", "listed", "unlisted", "accepted", "declined", "reportClosed", "minecraftNameSet", "deopped"] as const).map((kind) => ({ kind, player: "Mossfox" })),
  { kind: "banned", player: "Mossfox", reason: "", lasts: 3_600_000, discord: true },
  { kind: "kicked", player: "Mossfox", reason: "Back to work" },
  { kind: "linkMade", direct: false, uses: 1, lasts: 3_600_000 },
  { kind: "linkEnded", account: "mira" },
  { kind: "joinedByLink", player: "Mossfox", account: "mira" },
  { kind: "modUploaded", file: "quiet-minecarts-1.4.2.jar" },
  { kind: "modReplaced", file: "quiet-minecarts-1.4.2.jar" },
  { kind: "modRemoved", file: "quiet-minecarts-1.4.2.jar" },
  { kind: "modSwitched", file: "quiet-minecarts-1.4.2.jar", on: false },
  { kind: "backupDeleted", of: 5 },
  { kind: "backupDownloaded", of: 5 },
  { kind: "backupRestored", of: 5 },
  { kind: "restoreFailed", of: 5 },
  { kind: "command", text: "say hello" },
  ...(["commandSaved", "commandChanged", "commandRemoved"] as const).map((kind) => ({ kind, name: "Say hello" })),
];

test("each kind keeps its own fields and nothing that came along", () => {
  expect(DEEDS.map(({ kind }) => kind).sort()).toEqual((Object.keys(GROUP_OF) as ActivityKind[]).sort());
  const { log, rows } = filled();
  for (const deed of DEEDS) {
    const more = { ...deed, password: "S3CRET", token: "S3CRET" };
    log.add(adam, more, "survival");
  }
  expect(rows().map(({ kind, details }) => ({ kind, ...JSON.parse(details) }))).toEqual(DEEDS);
  expect(JSON.stringify(rows())).not.toContain("S3CRET");
});

test("a command keeps its arguments only behind one of Minecraft's own that carries no secret, and no address", () => {
  const { log, rows } = filled();
  for (const text of ["login S3CRET", "/Login S3CRET", "msg Mossfox S3CRET", "execute as Mossfox run login S3CRET", "say join https://example.org/S3CRET now", "minecraft:give Mossfox dirt"]) log.add(adam, { kind: "command", text }, "survival");
  expect(rows().map(({ details }) => JSON.parse(details).text)).toEqual(["login …", "Login …", "msg …", "execute as Mossfox run login …", "say join … now", "minecraft:give Mossfox dirt"]);
});

test("the name of a saved command and the reason of a ban or a kick keep no address", () => {
  const { log, rows } = filled();
  log.add(adam, { kind: "banned", player: "Mossfox", reason: "ads for x.org/S3CRET again" }, "survival");
  expect(JSON.parse(rows().pop()!.details)).toEqual({ player: "Mossfox", reason: "ads for \u2026 again" });
  log.add(adam, { kind: "kicked", player: "Mossfox", reason: "ads for x.org/S3CRET again" }, "survival");
  expect(JSON.parse(rows()[1].details)).toEqual({ player: "Mossfox", reason: "ads for \u2026 again" });
  const before = rows().length;
  log.add(adam, { kind: "commandSaved", name: "x.org/S3CRET map" }, "survival");
  expect(JSON.parse(rows()[before].details)).toEqual({ name: "\u2026 map" });
});

test("an entry says when, who and where, and its names stay", () => {
  const { db, time, log, rows } = filled();
  log.add(mira, { kind: "accepted", player: "Mossfox" }, "survival");
  log.add("schedule", { kind: "backupMade" }, "survival");
  log.add("script", { kind: "accountChanged", account: "mira", parts: ["password"] });
  db.exec("UPDATE servers SET name = 'Other', removedAt = 1");
  const line = (row: Row) => [row.at, row.account, row.name, row.server, row.serverName];
  expect(rows().map(line)).toEqual([
    [time.now, "m", "mira", "survival", "Survival"],
    [time.now, null, "schedule", "survival", "Survival"],
    [time.now, null, "script", null, null],
  ]);
});

test("an entry of a change that was undone is not there", async () => {
  const { parts, ids } = await filledApp();
  const count = () => parts.db.prepare("SELECT count(*) FROM activity").pluck().get();
  const jonas = { id: ids.jonas, name: "jonas" };
  const work = (fails: boolean) => () =>
    parts.sessions.change(() => {
      parts.log.add(jonas, { kind: "signOut" });
      if (fails) throw new Error("undone");
    });
  expect(work(true)).toThrow("undone");
  expect(count()).toBe(0);
  work(false)();
  parts.log.add(jonas, { kind: "signOut" });
  expect(count()).toBe(2);
});

test("failed sign ins are one entry per account in ten minutes with a count, and one for all unknown names", () => {
  const { time, log, rows } = filled();
  const start = time.now;
  const failed = () => rows().filter(({ kind }) => kind === "signInFailed").map(({ at, name, count }) => [(at - start) / MINUTE, name, count]);
  // A name can be one of the words.
  const all = [mira, adam, "unknown", { id: "u", name: "unknown" }] as const;
  for (let i = 0; i < 200; i++) for (const who of all) log.add(who, { kind: "signInFailed" });
  log.add(mira, { kind: "signIn" });
  expect(failed()).toEqual([[0, "mira", 200], [0, "adam", 200], [0, "unknown", 200], [0, "unknown", 200]]);
  const before = rows();
  time.now += 10 * MINUTE - 1;
  log.add(mira, { kind: "signInFailed" });
  // Only the number is another one: an entry that moved would be missing on a page or there twice.
  expect(rows().map((row) => ({ ...row, touched: 0 }))).toEqual(before.map((row, i) => ({ ...row, touched: 0, count: i === 0 ? 201 : row.count })));
  time.now += 1;
  for (const who of [mira, mira, "unknown"] as const) log.add(who, { kind: "signInFailed" });
  expect(failed().slice(4)).toEqual([[10, "mira", 2], [10, "unknown", 1]]);
  // A clock that was set back does not hide them until it has caught up.
  time.now = start - DAY;
  log.add(mira, { kind: "signInFailed" });
  expect(failed().slice(6)).toEqual([[-24 * 60, "mira", 1]]);
  expect(rows().filter(({ kind, count }) => (kind === "signInFailed") !== (count !== null))).toEqual([]);
});

test("wrong passwords in a session count apart from the sign in", () => {
  const { log, rows } = filled();
  for (const kind of ["passwordWrong", "signInFailed", "passwordWrong", "passwordWrong"] as const) log.add(mira, { kind });
  log.add(adam, { kind: "passwordWrong" });
  expect(rows().map(({ kind, name, count }) => [kind, name, count])).toEqual([["passwordWrong", "mira", 3], ["signInFailed", "mira", 1], ["passwordWrong", "adam", 1]]);
});

test("a right password without its code counts apart from a wrong one, once in ten minutes", () => {
  const { log, rows } = filled();
  for (let i = 0; i < 5; i++) for (const kind of ["codeMissing", "signInFailed"] as const) log.add(mira, { kind });
  expect(rows().map(({ kind, name, count }) => [kind, name, count])).toEqual([["codeMissing", "mira", 5], ["signInFailed", "mira", 5]]);
});

test("a wrong try writes just as much for a known name, an unknown one, the first and the next, however full the file is", () => {
  const folder = mkdtempSync(join(tmpdir(), "specula-activity-"));
  const file = join(folder, "specula.db");
  const db = openDb(file);
  onTestFinished(() => {
    db.close();
    rmSync(folder, { recursive: true, force: true });
  });
  const { log } = filled(db);
  const long = (by: { name: string }, letter: string) => ({ id: letter.repeat(36), name: by.name });
  const [first, again] = [long(adam, "a"), long(mira, "m")];
  /** The bytes that one try adds to a copy of the file. */
  const written = (by: By) => {
    const copy = join(folder, "copy.db");
    copyFileSync(file, copy);
    const other = openDb(copy);
    const { add } = createActivityLog(other, () => Date.UTC(2026, 11, 27));
    other.pragma("wal_checkpoint(TRUNCATE)");
    add(by, { kind: "signInFailed" });
    const { size } = statSync(`${copy}-wal`);
    other.close();
    return size;
  };
  for (let i = 0; i < 40; i++) log.add(first, { kind: "signOut" });
  for (const by of [again, "unknown"] as const) log.add(by, { kind: "signInFailed" });
  for (let between = 0; between < 40; between += 4) {
    db.pragma("wal_checkpoint(TRUNCATE)");
    const sizes = [first, again, "unknown" as const].map(written);
    expect(sizes[0]).toBeGreaterThan(4096);
    expect([between, ...sizes]).toEqual([between, sizes[0], sizes[0], sizes[0]]);
    for (let i = 0; i < 4; i++) log.add(first, { kind: "signOut" });
  }
});

test("an entry from before there was a count shows without one, and goes on counting", async () => {
  const { parts, write, read, time } = await reading();
  parts.db.prepare("INSERT INTO activity (at, kind, account, name, server, serverName, details) VALUES (?, 'signInFailed', 'm', 'mira', NULL, NULL, '{}')").run(time.now);
  expect((await read()).entries).toEqual([{ id: expect.any(String), at: time.now, by: mira, server: null, kind: "signInFailed" }]);
  write([mira, { kind: "signInFailed" }]);
  expect((await read()).entries).toMatchObject([{ at: time.now - MINUTE, count: 2 }]);
});

test("entries go after 90 days, with the next entry or the next start", () => {
  const { db, time, log, rows } = filled();
  log.add(adam, { kind: "signIn" });
  time.now += 1;
  log.add(adam, { kind: "signOut" });
  time.now += 90 * DAY - 1;
  log.add(adam, { kind: "signIn" });
  expect(rows().map(({ id }) => id)).toEqual([1, 2, 3]);
  time.now += 1;
  log.add(adam, { kind: "signOut" });
  expect(rows().map(({ id }) => id)).toEqual([2, 3, 4]);
  time.now += 200 * DAY;
  createActivityLog(db, () => time.now);
  expect(rows()).toEqual([]);
  // An id never comes back.
  log.add(adam, { kind: "signIn" });
  expect(rows().map(({ id }) => id)).toEqual([5]);
});

type Entry = [by: By, deed: Deed, server?: string];
/** The page of an admin whose own sign in is not in the log, a clock to move, and a way to write entries a minute apart. */
async function reading() {
  const time = { now: Date.UTC(2026, 11, 27) };
  const { parts, open, ids, fill } = await filledApp({ clock: () => time.now });
  const page = open();
  await page.signIn("adam");
  parts.db.exec("DELETE FROM activity");
  const write = (...entries: Entry[]) => {
    for (const entry of entries) {
      time.now += MINUTE;
      parts.log.add(...entry);
    }
  };
  const read = async (query = "") => (await page.send("GET", `/api/activity${query}`)).json() as ActivityPage;
  return { parts, page, time, write, read, ids, fill };
}

test("an admin reads what happened, newest first, with the names of then", async () => {
  const { parts, time, write, read } = await reading();
  expect(await read()).toEqual({ entries: [], more: false, people: [], servers: [] });
  write([mira, { kind: "accepted", player: "Mossfox" }, "survival"], ["unknown", { kind: "signInFailed" }]);
  parts.db.exec("UPDATE servers SET name = 'Other' WHERE id = 'survival'");
  write([{ id: "z", name: "Zoe" }, { kind: "started" }, "survival"], [adam, { kind: "accountChanged", account: "mira", parts: ["role"] }]);
  const page = await read();
  const id = (i: number) => page.entries[i].id;
  expect(page).toEqual({
    entries: [
      { id: id(0), at: time.now, by: adam, server: null, kind: "accountChanged", account: "mira", parts: ["role"] },
      { id: id(1), at: time.now - MINUTE, by: { id: "z", name: "Zoe" }, server: { id: "survival", name: "Other" }, kind: "started" },
      { id: id(2), at: time.now - 2 * MINUTE, by: "unknown", server: null, kind: "signInFailed", count: 1 },
      { id: id(3), at: time.now - 3 * MINUTE, by: mira, server: { id: "survival", name: "survival" }, kind: "accepted", player: "Mossfox", playerThere: false },
    ],
    more: false,
    people: [
      { ...adam, removed: true, last: time.now },
      { ...mira, removed: true, last: time.now - 3 * MINUTE },
      { id: "z", name: "Zoe", removed: true, last: time.now - MINUTE },
    ],
    servers: [{ id: "survival", name: "Other" }],
  });
});

test("every filter narrows the whole log, also together, and pages meet without a gap", async () => {
  const { write, read } = await reading();
  const some: Entry[] = [[mira, { kind: "listed", player: "Mossfox" }, "survival"], [adam, { kind: "started" }, "creative"], ["schedule", { kind: "backupMade" }, "survival"], [{ id: "s", name: "schedule" }, { kind: "signIn" }], [mira, { kind: "signIn" }], [adam, { kind: "settingsSaved", tabs: ["general"] }, "survival"], [{ id: "m2", name: "mira" }, { kind: "signOut" }]];
  write(...Array.from({ length: 20 }, () => some).flat());
  const all = async (query: string) => {
    const entries: Activity[] = [];
    for (let more = true; more; ) {
      const page = await read(`?${query}${entries.length ? `&before=${entries.at(-1)!.id}` : ""}`);
      expect(page.entries.length).toBeLessThanOrEqual(50);
      entries.push(...page.entries);
      more = page.more;
    }
    return entries;
  };
  const everything = await all("");
  expect([everything.length, new Set(everything.map(({ id }) => id)).size]).toEqual([140, 140]);
  const by = (id: string) => (e: Activity) => typeof e.by === "object" && e.by.id === id;
  const narrowed: [string, (e: Activity) => boolean][] = [
    ["server=survival", (e) => e.server?.id === "survival"],
    // Not the next one with that name.
    ["person=m", by("m")],
    ["person=m2", by("m2")],
    ["person=s", by("s")],
    ["groups=backups", (e) => e.kind === "backupMade"],
    ["groups=backups,settings", (e) => ["backupMade", "settingsSaved"].includes(e.kind)],
    ["groups=accounts&person=m", (e) => by("m")(e) && e.kind.startsWith("sign")],
    ["groups=players&person=m&server=survival", (e) => e.kind === "listed"],
  ];
  for (const [query, is] of narrowed) {
    const found = await all(query);
    expect(found.length, query).toBeGreaterThan(0);
    expect(found, query).toEqual(everything.filter(is));
  }
  for (const query of ["groups=", "server=constructor", "person=unknown", "person=schedule", "person=mira", "person=M", "person=", "person=%27%20OR%201%3D1%20--", "server=", "before=1"]) expect(await all(query), query).toEqual([]);
  // The lists for the filters are of the whole log.
  expect(await read("?groups=backups&before=1")).toMatchObject({ people: [adam, { id: "m2" }, mira, { id: "s", name: "schedule" }], servers: [{ id: "survival" }, { id: "creative" }] });
});

test("exactly 50 are one page", async () => {
  const { write, read } = await reading();
  write(...Array.from({ length: 50 }, (): Entry => [mira, { kind: "signIn" }]));
  expect(await read()).toMatchObject({ more: false });
  write([mira, { kind: "signIn" }]);
  const { entries, more } = await read();
  expect([entries.length, more]).toEqual([50, true]);
});

test("what is older than 90 days is not shown, also when nothing was written since", async () => {
  const { time, write, read, page } = await reading();
  write([mira, { kind: "started" }, "survival"], [adam, { kind: "signIn" }]);
  time.now += 90 * DAY;
  await page.signIn("olivia");
  expect((await read()).entries.map(({ kind }) => kind)).toEqual(["signIn", "signIn"]);
  time.now += MINUTE;
  expect(await read()).toMatchObject({ entries: [{ by: { name: "olivia" } }], people: [{ name: "olivia" }], servers: [] });
});

test("a removed account is marked, and who has its name now is someone else", async () => {
  const { page, write, read, ids, fill, time } = await reading();
  const was = { id: ids.mira, name: "mira" };
  write([was, { kind: "started" }, "survival"]);
  const last = time.now;
  expect((await read()).people).toEqual([{ ...was, removed: false, last }]);
  expect((await page.send("DELETE", `/api/accounts/${ids.mira}`)).statusCode).toBe(204);
  const next = { id: await fill.account("mira"), name: "mira" };
  write([next, { kind: "signIn" }]);
  const { people } = await read();
  expect(people.filter(({ name }) => name === "mira")).toEqual([{ ...next, removed: false, last: time.now }, { ...was, removed: true, last }]);
  const kinds = async (id: string) => (await read(`?person=${id}`)).entries.map(({ kind, by }) => [kind, by]);
  expect(await Promise.all([was.id, next.id, "mira"].map(kinds))).toEqual([[["started", was]], [["signIn", next]], []]);
});

test("a question of a wrong form is refused", async () => {
  const { page } = await reading();
  for (const query of ["groups=secrets", "groups=accounts,", "groups=accounts&groups=server", "before=x", "before=-1", "before=1.5", "before=1e3", "person=a&person=b", `person=${"x".repeat(101)}`, "__proto__=x", "account=x"]) {
    expect([query, ...(await page.call("GET", `/api/activity?${query}`))]).toEqual([query, 400, { error: "invalid" }]);
  }
});

test("only admins read it", async () => {
  const { app } = await filledApp();
  for (const [who, code] of [["jonas", 403], ["mira", 403], ["adam", 200], ["olivia", 200], ["", 401]] as const) {
    const page = browser(app);
    if (who) await page.signIn(who);
    const { statusCode, body } = await page.send("GET", "/api/activity");
    expect([who, statusCode, body.includes("entries")]).toEqual([who, code, code === 200]);
  }
});
