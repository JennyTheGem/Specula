import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, onTestFinished, test } from "vitest";
import { GROUP_OF, type ActivityKind, type Deed } from "../../shared/activity.ts";
import { createActivityLog } from "./activity.ts";
import { openDb } from "./db.ts";
import { filledApp } from "./testAccounts.ts";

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
  const written = (by: Parameters<typeof log.add>[0]) => {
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
