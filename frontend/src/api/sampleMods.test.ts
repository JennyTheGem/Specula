import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { modFolder } from "../../../shared/mods.ts";
import { ConfirmError } from "./confirm";
import { createSample } from "./sample";
import type { Server, ServerEvent } from "./types";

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
});
