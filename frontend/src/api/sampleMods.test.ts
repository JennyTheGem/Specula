import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { modFolder } from "../../../shared/mods.ts";
import { ConfirmError } from "./confirm";
import { createSample } from "./sample";
import { createMods } from "./sampleMods";
import type { Api, Server, ServerEvent } from "./types";

const as = (name: string, admin: boolean, typedAt = Date.now()) => localStorage.setItem("specula-sample-session", JSON.stringify({ name, admin, servers: admin ? {} : { survival: name === "mira" ? "moderator" : "helper", creative: "moderator" }, typedAt }));

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(Math, "random").mockReturnValue(0.99);
  as("admin", true);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const MOD = "blueprint-table-4.0.1.jar";
const MAP = "bluemap-5.9-fabric.jar";

function setup() {
  const { api, hands } = createSample();
  const server = (id = "creative") => hands.servers().find((s) => s.id === id)!;
  const names = (id?: string) => server(id).mods!.map(({ name }) => name);
  const newest = async () => (await api.activity({})).entries[0];
  return { api, hands, server, names, newest };
}

test("which types load mods, and which plugins", () => {
  expect(["Fabric", "Quilt", "Forge", "NeoForge", "Paper", "Purpur", "Vanilla", "constructor"].map(modFolder)).toEqual(["mods", "mods", "mods", "mods", "plugins", "plugins", null, null]);
});

test("the list is by name, and only admins get it", () => {
  const { api, names } = setup();
  expect(names()).toEqual(names().toSorted((a, b) => a.localeCompare(b, "en")));
  const seen = (name: string, admin: boolean) => {
    as(name, admin);
    const servers: Server[] = [];
    const stop = api.connect((event: ServerEvent) => event.type === "server" && servers.push(event.server));
    stop();
    return servers.map(({ mods }) => mods?.length ?? null);
  };
  expect(seen("admin", true)).toEqual([4, 5, 4]);
  expect(seen("mira", false)).toEqual([null, null]);
  expect(seen("jonas", false)).toEqual([null]);
});

test("switching a file off and deleting it change the list and are in the log", async () => {
  const { api, server, names, newest } = setup();
  await api.switchMod("creative", MOD, false);
  expect(server().mods!.find(({ name }) => name === MOD)!.on).toBe(false);
  const entry = await newest();
  expect(entry).toMatchObject({ kind: "modSwitched", file: MOD, on: false, by: { name: "admin" }, server: { id: "creative" } });
  // So already: nothing to log.
  await api.switchMod("creative", MOD, false);
  expect((await newest()).id).toBe(entry.id);
  await api.removeMod("creative", MOD);
  expect(names()).not.toContain(MOD);
  expect(await newest()).toMatchObject({ kind: "modRemoved", file: MOD });
});

test.each([
  ["a moderator", () => as("mira", false)],
  ["a helper", () => as("jonas", false)],
  ["nobody signed in", () => localStorage.setItem("specula-sample-session", "")],
])("%s changes nothing", async (_, who) => {
  const { api, server } = setup();
  const before = server().mods;
  who();
  await expect(api.switchMod("creative", MOD, false)).rejects.toThrow(/Not allowed|No server/);
  await expect(api.removeMod("creative", MOD)).rejects.toThrow(/Not allowed|No server/);
  expect(server().mods).toEqual(before);
});

test("deleting asks for an old password, last of all, and switching never does", async () => {
  const { api, names } = setup();
  as("admin", true, 0);
  await expect(api.removeMod("creative", MOD)).rejects.toBeInstanceOf(ConfirmError);
  await expect(api.removeMod("creative", "nothing.jar")).rejects.toThrow("not there");
  await expect(api.removeMod("survival", names("survival")[1])).rejects.toThrow("not stopped");
  expect(names()).toContain(MOD);
  await api.switchMod("creative", MOD, false);
});

test("nothing changes while the server runs, starts, stops or is backed up", async () => {
  const { api, hands, server } = setup();
  const refused = async (id: string, name: string) => {
    await expect(api.switchMod(id, name, false)).rejects.toThrow("not stopped");
    await expect(api.removeMod(id, name)).rejects.toThrow("not stopped");
  };
  await refused("survival", "TreeTrimmer_3.0.jar");
  for (const state of ["starting", "stopping"] as const) {
    hands.change("creative", { state });
    await refused("creative", MOD);
  }
  hands.change("creative", { state: "offline" });
  void hands.backUp("creative");
  await refused("creative", MOD);
  await vi.advanceTimersByTimeAsync(5000);
  expect(server().backingUp).toBe(false);
  await api.switchMod("creative", MOD, false);
  // A crashed one is still, too.
  await api.switchMod("modded", "cave-lights-1.1.jar", true);
});

test("nothing changes while a backup is restored, and it can again once that has ended", async () => {
  const { api, server } = setup();
  const before = server().mods;
  await api.restoreBackup("creative", server().backups[0].id);
  await expect(api.switchMod("creative", MOD, false)).rejects.toThrow("being restored");
  await expect(api.removeMod("creative", MOD)).rejects.toThrow("being restored");
  expect(server().mods).toEqual(before);
  await vi.advanceTimersByTimeAsync(5000);
  await api.switchMod("creative", MOD, false);
});

test("a file of Specula stays as it is", async () => {
  const { api, names } = setup();
  await expect(api.switchMod("creative", MAP, false)).rejects.toThrow("belongs to Specula");
  await expect(api.removeMod("creative", MAP)).rejects.toThrow("belongs to Specula");
  expect(names()).toContain(MAP);
});

test("another type never shows the files of the other folder, and gets its own back", () => {
  const { hands, server, names } = setup();
  const mods = names();
  hands.change("creative", { type: "Vanilla" });
  expect(server().mods).toBeNull();
  hands.change("creative", { type: "Paper" as Server["type"] });
  expect(server().mods).toEqual([]);
  hands.change("creative", { type: "NeoForge" });
  expect(names()).toEqual(mods);
});

test("a server that is gone takes its list along", async () => {
  const { api, server } = setup();
  const added = async () => {
    const [done] = await Promise.all([api.addServer({ name: "Creative", type: "Fabric", version: "26.4.1", memory: 2 }), vi.advanceTimersByTimeAsync(1000)]);
    return done;
  };
  await api.removeServer("creative");
  await expect(api.switchMod("creative", MOD, false)).rejects.toThrow("No server");
  await added();
  expect(server("creative-2").mods).toEqual([]);
  const mods = createMods();
  mods.forget("creative");
  expect(mods.of({ id: "creative", type: "Fabric" })).toEqual([]);
});

const jar = (name: string, size = 1000) => Object.defineProperty(new File(["x"], name), "size", { value: size });

/** Runs it to its end, or to its error. */
async function upload(api: Api, name: string, { size, replace = false, id = "creative", at }: { size?: number; replace?: boolean; id?: string; at?: (share: number, control: AbortController) => void } = {}) {
  const control = new AbortController();
  const shares: number[] = [];
  const work = api.uploadMod(id, jar(name, size), { replace, signal: control.signal, onProgress: (share) => (shares.push(share), at?.(share, control)) }).then(() => null, (error: unknown) => error);
  await vi.advanceTimersByTimeAsync(20_000);
  return { error: await work, shares };
}

test("an upload tells how far it is and keeps only name and size", async () => {
  const { api, server, names, newest } = setup();
  const { error, shares } = await upload(api, "new-lamps.jar", { size: 10_000_000 });
  expect(error).toBeNull();
  expect(shares).toEqual(shares.toSorted((a, b) => a - b));
  expect([shares.length, shares.at(-1)]).toEqual([20, 1]);
  expect(server().mods!.find(({ name }) => name === "new-lamps.jar")).toEqual({ name: "new-lamps.jar", size: 10_000_000, on: true });
  expect(names()).toEqual(names().toSorted((a, b) => a.localeCompare(b, "en")));
  expect(await newest()).toMatchObject({ kind: "modUploaded", file: "new-lamps.jar", server: { id: "creative" } });
});

test("the same name needs a yes, whatever its case, and one that is off stays off", async () => {
  const { api, server, names, newest } = setup();
  const before = server().mods;
  expect((await upload(api, "BLUEPRINT-table-4.0.1.jar")).error).toBeInstanceOf(Error);
  expect((await upload(api, "[Fabric] Soft Rain 1.2.jar")).error).toBeInstanceOf(Error);
  expect(server().mods).toEqual(before);
  expect((await upload(api, "[fabric] soft rain 1.2.jar", { replace: true, size: 5 })).error).toBeNull();
  expect(names()).toHaveLength(before!.length);
  expect(server().mods!.find(({ name }) => name === "[fabric] soft rain 1.2.jar")).toMatchObject({ size: 5, on: false });
  expect(await newest()).toMatchObject({ kind: "modReplaced", file: "[fabric] soft rain 1.2.jar" });
});

test.each([
  ["no jar", "a.zip", 1],
  ["a way out", "../x.jar", 1],
  ["a device of Windows", "con.jar", 1],
  ["a folder", "a.jar/b", 1],
  ["nothing in it", "a.jar", 0],
  ["one byte too many", "a.jar", 100_000_001],
  ["html", "<img src=x>.jar", 1],
  ["a file of Specula", "BlueMap-5.9-fabric.jar", 1],
])("refused: %s", async (_, name, size) => {
  const { api, server } = setup();
  const before = server().mods;
  const { error, shares } = await upload(api, name, { size, replace: true });
  expect(error).toBeInstanceOf(Error);
  expect(shares).toEqual([]);
  expect(server().mods).toEqual(before);
});

test("exactly 100 MB may go", async () => {
  expect((await upload(setup().api, "a.jar", { size: 100_000_000 })).error).toBeNull();
});

test.each([
  ["a moderator", () => as("mira", false)],
  ["a helper", () => as("jonas", false)],
  ["nobody signed in", () => localStorage.setItem("specula-sample-session", "")],
  ["an old password", () => as("admin", true, 0)],
])("%s uploads nothing", async (who, change) => {
  const { api, server } = setup();
  change();
  const { error, shares } = await upload(api, "new-lamps.jar");
  if (who === "an old password") expect(error).toBeInstanceOf(ConfirmError);
  else expect(String(error)).toMatch(/Not allowed|No server/);
  expect(shares).toEqual([]);
  expect(server().mods!.some(({ name }) => name === "new-lamps.jar")).toBe(false);
});

test("what changes on the way ends it: a start, a cancel, a lost right, a break, a server that is gone", async () => {
  const { api, hands, names } = setup();
  const half = (then: (control: AbortController) => void) => upload(api, "new-lamps.jar", { at: (share, control) => share === 0.5 && then(control) });
  expect((await upload(api, "new-lamps.jar", { id: "survival" })).error).toMatchObject({ message: "Survival is not stopped" });
  const started = await half(() => hands.change("creative", { state: "starting" }));
  expect(started.error).toMatchObject({ message: "Creative is not stopped" });
  // At once, not only at the end.
  expect(started.shares.at(-1)).toBe(0.5);
  hands.change("creative", { state: "offline" });
  expect((await half((control) => control.abort())).error).toMatchObject({ name: "AbortError" });
  expect(String((await half(() => as("mira", false))).error)).toContain("Not allowed");
  as("admin", true);
  hands.breakUpload();
  expect((await upload(api, "new-lamps.jar")).error).toMatchObject({ message: "The upload broke off" });
  expect(names()).not.toContain("new-lamps.jar");
  // The next try goes through.
  expect((await upload(api, "new-lamps.jar")).error).toBeNull();
  as("admin", true);
  expect((await half(() => void api.removeServer("creative"))).error).toBeInstanceOf(Error);
});

test("a restore that begins ends an upload under way, and nothing of it lands", async () => {
  const { api, server, names, newest } = setup();
  const { id } = server().backups[0];
  const { error, shares } = await upload(api, "new-lamps.jar", { size: 10_000_000, at: (share) => share === 0.5 && void api.restoreBackup("creative", id) });
  expect(error).toMatchObject({ message: "A backup is being restored" });
  expect(shares.at(-1)).toBe(0.5);
  expect(await newest()).toMatchObject({ kind: "backupRestored" });
  expect(names()).not.toContain("new-lamps.jar");
  // Nor does one begin, or replace a file, while it runs.
  await api.restoreBackup("creative", id);
  const before = server().mods;
  const late = api.uploadMod("creative", jar(MOD, 5), { replace: true, signal: new AbortController().signal, onProgress: () => {} });
  await expect(late).rejects.toThrow("being restored");
  expect(server().mods).toEqual(before);
});

test("Vanilla takes nothing", async () => {
  const { api, hands } = setup();
  hands.change("creative", { type: "Vanilla" });
  expect((await upload(api, "new-lamps.jar")).error).toBeInstanceOf(Error);
});

test("an upload belongs to who began it and to the type it was for", async () => {
  const { api, hands, names, newest } = setup();
  const last = (await newest()).id;
  const half = (then: () => unknown, replace = false, name = "new-lamps.jar") => upload(api, name, { replace, size: 10_000_000, at: (share) => share === 0.5 && void then() });
  // Their password is old, and the log would name them.
  expect(String((await half(() => as("rowan", true, 0))).error)).toContain("changed meanwhile");
  as("admin", true);
  // The yes was for the old file in the other folder.
  expect(String((await half(() => hands.change("creative", { type: "Paper" as Server["type"] }), true, MOD)).error)).toContain("changed meanwhile");
  expect(names()).toEqual([]);
  hands.change("creative", { type: "Fabric" });
  expect(String((await half(() => api.saveSettings("creative", { general: { type: "NeoForge" } }))).error)).toContain("changed meanwhile");
  expect(names()).not.toContain("new-lamps.jar");
  const entries = (await api.activity({})).entries;
  expect(entries.slice(0, entries.findIndex(({ id }) => id === last)).map(({ kind }) => kind)).toEqual(["settingsSaved"]);
});

test("only a real yes replaces a file", async () => {
  const { api, server } = setup();
  const before = server().mods;
  for (const replace of ["false", 1, {}] as unknown as boolean[]) expect(String((await upload(api, MOD, { replace })).error)).toContain("is there");
  expect(server().mods).toEqual(before);
});
