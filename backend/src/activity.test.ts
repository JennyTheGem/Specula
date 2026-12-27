import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, onTestFinished, test } from "vitest";
import { GROUP_OF, type Activity, type ActivityKind, type ActivityPage, type Deed } from "../../shared/activity.ts";
import { createActivityLog, type Doer } from "./activity.ts";
import { openDb } from "./db.ts";
import { browser, filledApp } from "./testAccounts.ts";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const mira = { id: "m", name: "mira" };
const adam = { id: "a", name: "adam" };

type Row = { id: number; at: number; kind: string; account: string | null; name: string; server: string | null; serverName: string | null; details: string };

/** A log with a clock to move. */
function filled(db = openDb(":memory:")) {
  const time = { now: Date.UTC(2026, 11, 27) };
  db.exec("INSERT INTO servers VALUES ('survival', 'Survival', 'Fabric', '1.21.11', 4, 0, NULL)");
  const rows = () => db.prepare<[], Row>("SELECT * FROM activity ORDER BY id").all();
  return { db, time, log: createActivityLog(db, () => time.now), rows };
}

const DEEDS: Deed[] = [
  ...(["setUp", "signIn", "signOut", "signInFailed", "otherSessionsEnded", "passwordChanged", "minecraftNameRemoved", "serverAdded", "serverRemoved", "started", "stopped", "restarted", "crashed", "maintenanceOff", "backupMade", "discordTokenSet", "discordTokenReplaced", "discordTokenRemoved"] as const).map((kind) => ({ kind })),
  { kind: "sessionEnded", browser: "Edge", system: null },
  ...(["accountAdded", "accountRemoved", "handedOver"] as const).map((kind) => ({ kind, account: "jonas" })),
  { kind: "accountChanged", account: "jonas", parts: ["role", "password"] },
  { kind: "countdownPlanned", action: "stop", seconds: 60 },
  { kind: "countdownCancelled", action: "stop" },
  { kind: "crashRestart", on: false },
  { kind: "maintenanceOn", kicked: 2 },
  { kind: "maintenanceChanged", kicked: 0 },
  { kind: "settingsSaved", tabs: ["general"] },
  ...(["unbanned", "banEnded", "listed", "unlisted", "accepted", "declined", "minecraftNameSet"] as const).map((kind) => ({ kind, player: "Mossfox" })),
  { kind: "backupDeleted", of: 5 },
  { kind: "backupDownloaded", of: 5 },
];
const TYPED: Deed[] = [
  { kind: "command", text: "login S3CRET" },
  ...(["commandSaved", "commandChanged", "commandRemoved"] as const).map((kind) => ({ kind, name: "S3CRET" })),
  { kind: "kicked", player: "Mossfox", reason: "S3CRET" },
  { kind: "banned", player: "Mossfox", reason: "S3CRET" },
];

test("each kind keeps its own fields and nothing that came along", () => {
  expect([...DEEDS, ...TYPED].map(({ kind }) => kind).sort()).toEqual((Object.keys(GROUP_OF) as ActivityKind[]).sort());
  const { log, rows } = filled();
  for (const deed of DEEDS) {
    const more = { ...deed, password: "S3CRET", token: "S3CRET" };
    log.add(adam, more, "survival");
  }
  expect(rows().map(({ kind, details }) => ({ kind, ...JSON.parse(details) }))).toEqual(DEEDS);
  expect(JSON.stringify(rows())).not.toContain("S3CRET");
});

test("what people type needs its rule first", () => {
  const { log, rows } = filled();
  for (const deed of TYPED) expect(() => log.add(adam, deed, "survival"), deed.kind).toThrow("no rule yet");
  expect(rows()).toEqual([]);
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

test("failed sign ins leave one entry per account in ten minutes, and one for all unknown names", () => {
  const { time, log, rows } = filled();
  const start = time.now;
  const failed = () => rows().filter(({ kind }) => kind === "signInFailed").map(({ at, name }) => [(at - start) / MINUTE, name]);
  // A name can be one of the words.
  const all = [mira, adam, "unknown", { id: "u", name: "unknown" }] as const;
  for (let i = 0; i < 50; i++) for (const who of all) log.add(who, { kind: "signInFailed" });
  log.add(mira, { kind: "signIn" });
  expect(failed()).toEqual([[0, "mira"], [0, "adam"], [0, "unknown"], [0, "unknown"]]);
  time.now += 10 * MINUTE - 1;
  log.add(mira, { kind: "signInFailed" });
  expect(failed()).toHaveLength(4);
  time.now += 1;
  for (const who of [mira, mira, "unknown"] as const) log.add(who, { kind: "signInFailed" });
  expect(failed().slice(4)).toEqual([[10, "mira"], [10, "unknown"]]);
  // A clock that was set back does not hide them until it has caught up.
  time.now = start - DAY;
  log.add(mira, { kind: "signInFailed" });
  expect(failed()).toHaveLength(7);
});

test("a failed sign in writes just as much for a known name, an unknown one and one that leaves no entry", () => {
  const folder = mkdtempSync(join(tmpdir(), "specula-activity-"));
  const db = openDb(join(folder, "specula.db"));
  onTestFinished(() => {
    db.close();
    rmSync(folder, { recursive: true, force: true });
  });
  const { log, rows } = filled(db);
  const written = (by: Doer) => {
    const size = () => statSync(join(folder, "specula.db-wal")).size;
    const before = size();
    log.add(by, { kind: "signInFailed" });
    return size() - before;
  };
  log.add(adam, { kind: "signIn" });
  const first = written("unknown");
  expect(first).toBeGreaterThan(4096);
  expect([written("unknown"), written(mira), written(mira), written(adam), written("unknown")]).toEqual(Array(5).fill(first));
  expect(rows()).toHaveLength(4);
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

type Entry = [by: Doer, deed: Deed, server?: string];
/** The page of an admin whose own sign in is not in the log, a clock to move, and a way to write entries a minute apart. */
async function reading() {
  const time = { now: Date.UTC(2026, 11, 27) };
  const { parts, open } = await filledApp({ clock: () => time.now });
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
  return { parts, page, time, write, read };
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
      { id: id(0), at: time.now, by: { name: "adam" }, server: null, kind: "accountChanged", account: "mira", parts: ["role"] },
      { id: id(1), at: time.now - MINUTE, by: { name: "Zoe" }, server: { id: "survival", name: "Other" }, kind: "started" },
      { id: id(2), at: time.now - 2 * MINUTE, by: "unknown", server: null, kind: "signInFailed" },
      { id: id(3), at: time.now - 3 * MINUTE, by: { name: "mira" }, server: { id: "survival", name: "survival" }, kind: "accepted", player: "Mossfox" },
    ],
    more: false,
    people: ["adam", "mira", "Zoe"],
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
  const by = (name: string) => (e: Activity) => typeof e.by === "object" && e.by.name === name;
  const narrowed: [string, (e: Activity) => boolean][] = [
    ["server=survival", (e) => e.server?.id === "survival"],
    // Also the one who had that name before.
    ["person=mira", by("mira")],
    ["person=schedule", by("schedule")],
    ["groups=backups", (e) => e.kind === "backupMade"],
    ["groups=backups,settings", (e) => ["backupMade", "settingsSaved"].includes(e.kind)],
    ["groups=accounts&person=mira", (e) => by("mira")(e) && e.kind.startsWith("sign")],
    ["groups=players&person=mira&server=survival", (e) => e.kind === "listed"],
  ];
  for (const [query, is] of narrowed) {
    const found = await all(query);
    expect(found.length, query).toBeGreaterThan(0);
    expect(found, query).toEqual(everything.filter(is));
  }
  for (const query of ["groups=", "server=constructor", "person=unknown", "person=MIRA", "person=%27%20OR%201%3D1%20--", "server=", "before=1"]) expect(await all(query), query).toEqual([]);
  // The lists for the filters are of the whole log.
  expect(await read("?groups=backups&before=1")).toMatchObject({ people: ["adam", "mira", "schedule"], servers: [{ id: "survival" }, { id: "creative" }] });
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
  expect(await read()).toMatchObject({ entries: [{ by: { name: "olivia" } }], people: ["olivia"], servers: [] });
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
