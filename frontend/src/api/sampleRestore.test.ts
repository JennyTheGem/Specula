import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { DAILY_BACKUP } from "../schedule";
import { ConfirmError } from "./confirm";
import { createSample } from "./sample";
import { createSampleDev } from "./sampleDev";
import type { Server } from "./types";

const as = (name: string, typedAt = Date.now()) => localStorage.setItem("specula-sample-session", JSON.stringify({ name, admin: name === "admin" || name === "owner", typedAt }));
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(Math, "random").mockReturnValue(0.99);
  as("admin");
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function setup() {
  const { api, hands } = createSample();
  const get = (id = "creative") => hands.servers().find((s) => s.id === id)!;
  /** How it fails. */
  const no = (work: Promise<unknown>) => work.then(() => "worked", (error: Error) => error.message);
  /** What someone gets who connects now, as after a reload. */
  const look = (name: string, id = "creative") => {
    as(name);
    let server: Server | undefined;
    api.connect((e) => void (e.type === "server" && e.server.id === id && (server = e.server)))();
    as("admin");
    return server!;
  };
  const log = async () => (await api.activity({ groups: ["backups"] })).entries;
  return { api, hands, get, no, look, log };
}

test.each(["offline", "crashed"] as const)("a %s server: it answers at once, shows what runs, and the end comes with the live data", async (state) => {
  const { api, hands, get, look, log } = setup();
  hands.change("creative", { state });
  const [, old] = get().backups;
  const before = get();
  await api.restoreBackup("creative", old.id);
  expect(get().restoring).toEqual({ id: old.id, at: old.at });
  expect(look("admin")).toMatchObject({ restoring: { id: old.id }, restored: null });
  await pass(5000);
  expect(look("admin")).toEqual({ ...before, nextTryAt: null, world: old.ran, restored: { of: old.at, worked: true } });
  expect((await log())[0]).toMatchObject({ kind: "backupRestored", of: old.at, by: { name: "admin" }, server: { id: "creative" } });
  // The next backup takes the place of the replaced world.
  void api.createBackup("creative");
  expect(get().restored).not.toBeNull();
  await pass(5000);
  expect(get().restored).toBeNull();
  expect(get().backups[0].ran).toEqual(old.ran);
});

test("a failed one leaves everything as it was", async () => {
  const { hands, get, log } = setup();
  const before = get();
  hands.failRestore("creative");
  expect(get().restoring).not.toBeNull();
  await pass(5000);
  expect(get()).toEqual({ ...before, restored: { of: before.backups[0].at, worked: false } });
  expect((await log())[0]).toMatchObject({ kind: "restoreFailed", of: before.backups[0].at });
});

test("only admins hear of it", async () => {
  const { api, get, look } = setup();
  await api.restoreBackup("creative", get().backups[0].id);
  expect(look("mira")).toMatchObject({ restoring: null, restored: null, backups: [] });
  await pass(5000);
  expect(look("mira")).toMatchObject({ restoring: null, restored: null });
});

test("refused: without the right, on a server that runs or moves, for a backup that is not its own, twice, with an old password", async () => {
  const { api, hands, get, no, log } = setup();
  const mine = get().backups[0].id;
  const [top] = await log();
  for (const [name, why] of [["mira", "Not allowed"], ["jonas", "No server called creative"], ["", "Not allowed"]]) {
    if (name) as(name);
    else localStorage.setItem("specula-sample-session", "");
    expect(await no(api.restoreBackup("creative", mine)), name).toMatch(name ? why : /./);
  }
  as("admin");
  for (const state of ["online", "starting", "stopping"] as const) {
    hands.change("creative", { state });
    expect(await no(api.restoreBackup("creative", mine)), state).toBe("Creative is not stopped");
  }
  hands.change("creative", { state: "offline" });
  expect(await no(api.restoreBackup("creative", "nothing"))).toBe("This backup is gone");
  expect(await no(api.restoreBackup("nowhere", mine))).toMatch("No server called nowhere");
  void api.createBackup("modded");
  await pass(5000);
  expect(await no(api.restoreBackup("creative", get("modded").backups[0].id))).toBe("This backup is gone");
  void api.createBackup("creative");
  expect(await no(api.restoreBackup("creative", mine))).toBe("Creative is not stopped");
  await pass(5000);
  as("admin", Date.now() - 11 * 60_000);
  await expect(api.restoreBackup("creative", mine)).rejects.toBeInstanceOf(ConfirmError);
  expect([get().restoring, get().restored]).toEqual([null, null]);
  as("admin");
  const both = await Promise.all([no(api.restoreBackup("creative", mine)), no(api.restoreBackup("creative", get().backups[0].id))]);
  expect(both).toEqual(["worked", "A backup is being restored"]);
  await pass(5000);
  const kinds = (await log()).map(({ id, kind }) => (id === top.id ? "before" : kind));
  expect(kinds.slice(0, 4)).toEqual(["backupRestored", "backupMade", "backupMade", "before"]);
});

test("while it runs nothing else touches the server's files, also not from the dev tools", async () => {
  const { api, get, no } = setup();
  const [first, second] = get().backups;
  await api.restoreBackup("creative", first.id);
  const busy = "A backup is being restored";
  expect(await no(api.start("creative"))).toBe(busy);
  expect(await no(api.restart("creative"))).toBe(busy);
  expect(await no(api.createBackup("creative"))).toBe(busy);
  expect(await no(api.deleteBackup("creative", second.id))).toBe(busy);
  expect(await no(api.removeServer("creative"))).toBe("busy");
  expect(get()).toMatchObject({ state: "offline", backups: [first, second] });
  await pass(5000);
  expect(await no(api.deleteBackup("creative", second.id))).toBe("worked");

  const { dev } = createSampleDev();
  const creative = () => dev.servers().find((s) => s.id === "creative")!;
  dev.triggers.restoreFails.run(creative());
  for (const name of ["restoreFails", "backup", "online"] as const) expect(dev.triggers[name].when(creative()), name).toBe(false);
});

test("a crashed server stays crashed when a restart is refused", async () => {
  const { api, hands, get, no } = setup();
  hands.change("creative", { state: "crashed" });
  await api.restoreBackup("creative", get().backups[0].id);
  await no(api.restart("creative"));
  expect(get().state).toBe("crashed");
});

test("a start that waited for a stop does not run into a restore", async () => {
  const { api, hands, get, no } = setup();
  hands.change("creative", { state: "online" });
  const [{ id }] = get().backups;
  void api.stop("creative");
  const started = no(api.start("creative"));
  while (get().state !== "offline") {
    vi.advanceTimersByTime(100);
    await null;
  }
  // Gets in right after the stop, before the start has its turn.
  for (let i = 0; i < 9 && !get().restoring; i++) {
    void no(api.restoreBackup("creative", id));
    await null;
  }
  expect(get().restoring).not.toBeNull();
  await pass(5000);
  expect(get()).toMatchObject({ state: "offline", restoring: null, restored: { worked: true } });
  expect(await started).toBe("A backup is being restored");
});

test("another type and version saved while it runs stay, and the server starts with them", async () => {
  const { api, get } = setup();
  const [, old] = get().backups;
  const wanted = { type: "NeoForge", version: "1.21.11" } as const;
  await api.restoreBackup("creative", old.id);
  const saved = api.saveSettings("creative", { general: { ...wanted, memory: 3 }, game: { maxPlayers: 7, viewDistance: 5 }, backups: { keep: 5 } });
  await pass(500);
  await saved;
  expect(get()).toMatchObject({ ...wanted, state: "offline", restoring: { id: old.id }, restored: null, restartNeeded: false });
  await pass(5000);
  const kept = { general: { ...wanted, memory: 3 }, game: { maxPlayers: 7, viewDistance: 5 }, backups: { keep: 5 } };
  expect(get()).toMatchObject({ ...wanted, state: "offline", restoring: null, restored: { of: old.at, worked: true }, restartNeeded: false });
  expect(await api.settings("creative")).toMatchObject(kept);
  const lines: string[] = [];
  const close = api.connect((e) => void (e.type === "log" && e.serverId === "creative" && lines.push(...e.lines.map((l) => l.message))));
  lines.length = 0;
  void api.start("creative");
  await pass(8000);
  close();
  expect(lines).toContain("Loading Minecraft 1.21.11 with NeoForge");
  expect(get()).toMatchObject({ ...wanted, state: "online", maxPlayers: 7, memory: { limit: 3 }, restartNeeded: false });
  expect(await api.settings("creative")).toMatchObject(kept);
  // What was put back is still what it was made with.
  expect(get().backups.find((b) => b.id === old.id)!.ran).toEqual({ type: "Fabric", version: "1.21.11" });
});

test("a planned backup is skipped and the list says why", async () => {
  vi.setSystemTime(new Date("2026-12-28T02:00:00Z"));
  as("admin");
  const { api, get } = setup();
  const saved = api.saveSettings("creative", { schedule: { jobs: [{ id: "b", ...DAILY_BACKUP }] } });
  await pass(1000);
  await saved;
  await pass(Date.parse("2026-12-28T03:00:00Z") - Date.now() - 1000);
  as("admin");
  await api.restoreBackup("creative", get().backups[0].id);
  await pass(6000);
  expect(get().backups).toHaveLength(2);
  expect((await api.settings("creative")).schedule.skipped).toEqual([{ job: "b", at: Date.parse("2026-12-28T03:00:00Z"), why: "restore" }]);
});

test("a server that is gone meanwhile leaves no entry", async () => {
  const { api, hands, get, log } = setup();
  const [top] = await log();
  await api.restoreBackup("creative", get().backups[0].id);
  hands.removeServers();
  await pass(5000);
  expect((await log())[0]).toEqual(top);
});
