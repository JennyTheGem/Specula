import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { createSample } from "./sample";
import type { ServerSettings } from "./types";

const as = (name: string) => localStorage.setItem("specula-sample-session", name);
const random = vi.spyOn(Math, "random");

beforeEach(() => {
  vi.useFakeTimers();
  // Nobody comes or goes on their own.
  random.mockReturnValue(0.99);
  as("admin");
});
afterEach(() => {
  vi.useRealTimers();
});

function setup() {
  const { api, hands } = createSample();
  const server = (id = "survival") => hands.servers().find((s) => s.id === id)!;
  const online = () => server().online.map((p) => p.name);
  const newest = async () => (await api.activity({})).entries[0];
  return { api, hands, server, online, newest };
}

test("only admins turn it on and off, everyone who sees the server sees it", async () => {
  const { api, hands, server } = setup();
  for (const name of ["mira", "jonas"]) {
    as(name);
    await expect(api.maintenance("survival")).rejects.toThrow("Not allowed");
    await expect(api.startMaintenance("survival", {}, true)).rejects.toThrow("Not allowed");
    await expect(api.endMaintenance("survival")).rejects.toThrow("Not allowed");
  }
  expect(server().maintenance).toBeNull();
  as("admin");
  await api.startMaintenance("survival", {}, false);
  as("jonas");
  let seen: unknown;
  api.connect((event) => event.type === "server" && (seen = event.server.maintenance))();
  expect(seen).toEqual({ since: Date.now(), always: { operators: true, admins: true } });
  hands.end();
});

test("kick throws out who is not picked and cannot always join, they read the own text", async () => {
  const { api, server, online, newest } = setup();
  const lines: string[] = [];
  const stop = api.connect((event) => event.type === "log" && event.serverId === "survival" && lines.push(...event.lines.map((l) => l.message)));
  await api.startMaintenance("survival", { players: ["LENA_BAUT"], message: " Back at\n8 " }, false);
  expect(online()).toHaveLength(5);
  expect(await newest()).toMatchObject({ kind: "maintenanceOn", kicked: 0, by: { name: "admin" } });
  const since = server().maintenance;
  vi.setSystemTime(Date.now() + 60_000);

  await api.startMaintenance("survival", {}, true);
  expect(online()).toEqual(["Mossfox", "Kupferkessel", "lena_baut", "Nachtfalter"]);
  expect(server().maintenance).toEqual(since);
  expect(lines).toContain("Kicked TinkerTom: Back at 8");
  expect(await newest()).toMatchObject({ kind: "maintenanceChanged", kicked: 1 });
  // It is no kick of theirs.
  expect((await api.player("survival", "TinkerTom"))?.marks?.filter((mark) => mark.at === Date.now())).toEqual([]);
  // Nothing new, no entry.
  const { id } = await newest();
  await api.startMaintenance("survival", {}, true);
  expect((await newest()).id).toBe(id);
  stop();
});

test("only picked players and who can always join come in, a ban still wins", async () => {
  const { api, online, hands, server } = setup();
  await api.startMaintenance("survival", { players: ["oxid4te", "xX_griefer_Xx", "Birkenrinde"] }, true);
  expect(online()).toEqual(["Mossfox", "Kupferkessel", "Nachtfalter"]);
  const stop = api.connect(() => {});
  random.mockReturnValue(0.05);
  await vi.advanceTimersByTimeAsync(60_000);
  expect(online().sort()).toEqual(["Birkenrinde", "Kupferkessel", "Mossfox", "Nachtfalter", "oxid4te"]);
  expect(hands.guests({ ...server(), maintenance: null })).toContain("TinkerTom");
  stop();
});

test("it outlasts a stop, a crash, a restart and a planned one, and works on a stopped server", async () => {
  const { api, hands, server } = setup();
  await api.startMaintenance("survival", {}, false);
  const { maintenance } = server();
  await api.plan("survival", "restart", 10, "");
  await vi.advanceTimersByTimeAsync(20_000);
  expect(server()).toMatchObject({ state: "online", online: [], maintenance });
  hands.change("survival", { state: "crashed", online: [] });
  const started = api.start("survival");
  await vi.advanceTimersByTimeAsync(5000);
  await started;
  expect(server()).toMatchObject({ state: "online", maintenance });

  await api.startMaintenance("creative", {}, true);
  expect(server("creative")).toMatchObject({ state: "offline", maintenance: { since: Date.now() } });
  await api.endMaintenance("creative");
  expect(server("creative").maintenance).toBeNull();
});

test("off keeps the picks and the text for the next time, and the whitelist was never touched", async () => {
  const { api, server, newest } = setup();
  const { whitelist } = server();
  await api.startMaintenance("survival", { players: ["oxid4te", "OXID4TE"], message: "Back at 8" }, false);
  await api.endMaintenance("survival");
  expect(await newest()).toMatchObject({ kind: "maintenanceOff" });
  const { id } = await newest();
  await api.endMaintenance("survival");
  expect((await newest()).id).toBe(id);
  expect(await api.maintenance("survival")).toEqual({ players: ["oxid4te"], message: "Back at 8", always: { operators: true, admins: true }, operators: ["Mossfox"], admins: ["Kupferkessel", "Nachtfalter"], language: "en" });
  expect(server().whitelist).toEqual(whitelist);
});

test("the backend refuses what no form sends, and changes nothing then", async () => {
  const { api, server } = setup();
  const wrong = [{ players: ["a b"] }, { players: "Mossfox" }, { players: Array.from({ length: 51 }, (_, i) => `Player${i}`) }, { message: 5 }, { players: [["Mossfox"]] }];
  for (const changes of wrong) await expect(api.startMaintenance("survival", changes as never, true)).rejects.toThrow();
  expect(server()).toMatchObject({ maintenance: null, online: { length: 5 } });
  await api.startMaintenance("survival", { message: "a".repeat(300) }, false);
  expect((await api.maintenance("survival")).message).toHaveLength(200);
  // Nobody could read it, so it counts as empty.
  await api.startMaintenance("survival", { message: "\u200b\u3164" }, false);
  expect((await api.maintenance("survival")).message).toBe("");
});

test("the status page says it, a crash stays hidden", async () => {
  const { api, hands } = setup();
  const status: Partial<ServerSettings["status"]> = { public: true };
  const saved = api.saveSettings("survival", { status });
  await vi.advanceTimersByTimeAsync(1000);
  await saved;
  expect(await api.status("survival")).not.toHaveProperty("maintenance");
  await api.startMaintenance("survival", {}, false);
  const page = await api.status("survival");
  expect(page).toMatchObject({ online: true, maintenance: true, players: { online: 5 } });
  // It would read as the start of the maintenance.
  expect(page).not.toHaveProperty("since");
  hands.change("survival", { state: "crashed", online: [] });
  expect(await api.status("survival")).toMatchObject({ online: false, maintenance: true });
  expect(JSON.stringify(await api.status("survival"))).not.toContain("crash");
});

const settle = async <T>(work: Promise<T>) => (await Promise.all([work.catch((error: Error) => error), vi.advanceTimersByTimeAsync(1000)]))[0];
const justSignedIn = (name = "admin") => as(JSON.stringify({ name, admin: true, typedAt: Date.now() }));

test("who can always join is a setting of each server, it counts at once and says so to everyone", async () => {
  const { api, server, online, newest } = setup();
  await api.startMaintenance("survival", {}, true);
  expect(online()).toEqual(["Mossfox", "Kupferkessel", "Nachtfalter"]);
  const { since } = server().maintenance!;

  expect(await settle(api.saveSettings("survival", { maintenance: { operators: false } }))).toMatchObject({ maintenance: { operators: false, admins: true } });
  expect(server().maintenance).toEqual({ since, always: { operators: false, admins: true } });
  expect(await newest()).toMatchObject({ kind: "settingsSaved", tabs: ["general"], by: { name: "admin" }, server: { name: "Survival" } });
  // Nobody is thrown out for it, only when that is asked for.
  expect(online()).toContain("Mossfox");
  await api.startMaintenance("survival", {}, true);
  expect(online()).toEqual(["Kupferkessel", "Nachtfalter"]);

  await settle(api.saveSettings("survival", { maintenance: { admins: false } }));
  await api.startMaintenance("survival", {}, true);
  expect(online()).toEqual([]);
  expect((await api.settings("creative")).maintenance).toEqual({ operators: true, admins: true });
  // It stays for the next time.
  await api.endMaintenance("survival");
  await api.startMaintenance("survival", {}, false);
  expect(server().maintenance?.always).toEqual({ operators: false, admins: false });
});

test("only admins change it, and made up values change nothing", async () => {
  const { api } = setup();
  for (const name of ["mira", "jonas"]) {
    as(name);
    expect(await settle(api.saveSettings("survival", { maintenance: { operators: false } }))).toEqual(new Error("Not allowed"));
  }
  as("");
  expect(await settle(api.saveSettings("survival", { maintenance: { operators: false } }))).toBeInstanceOf(Error);
  as("admin");
  for (const wrong of [{ operators: "no" }, { admins: null }, { admins: 1 }, { everyone: true }, { constructor: true }]) expect(await settle(api.saveSettings("survival", { maintenance: { operators: false, ...wrong } as never })), JSON.stringify(wrong)).toBeInstanceOf(Error);
  expect((await api.settings("survival")).maintenance).toEqual({ operators: true, admins: true });
});

test("an admin sets, changes and removes only the own Minecraft name, and who can join follows", async () => {
  const { api, hands, server, newest } = setup();
  await api.startMaintenance("survival", {}, false);
  const guests = () => hands.guests(server());
  const names = async () => (await api.accounts()).map(({ name, minecraftName }) => [name, minecraftName]);
  // A second argument is somebody else's id, it does not count.
  expect(await settle((api.setMinecraftName as (...args: string[]) => Promise<boolean>)("PixelPaula", "a1"))).toBe(true);
  expect(await names()).toEqual([["owner", "Kupferkessel"], ["mira", undefined], ["jonas", undefined], ["admin", "PixelPaula"], ["lotte", undefined], ["nora", undefined], ["finja", undefined]]);
  expect(guests()).toEqual(["Mossfox", "Kupferkessel", "PixelPaula"]);
  expect(await newest()).toMatchObject({ kind: "minecraftNameSet", player: "PixelPaula", by: { name: "admin" }, server: null });
  await api.ban("survival", "pixelpaula", "");
  expect(guests()).toEqual(["Mossfox", "Kupferkessel"]);
  await api.unban("survival", "pixelpaula");

  expect(await settle(api.setMinecraftName(null))).toBe(true);
  expect(guests()).toEqual(["Mossfox", "Kupferkessel"]);
  expect(await newest()).toMatchObject({ kind: "minecraftNameRemoved" });
  const { id } = await newest();
  expect(await settle(api.setMinecraftName(null))).toBe(true);
  expect((await newest()).id).toBe(id);
});

test("the name of someone who is no admin any more, or is gone, does not count and is free", async () => {
  for (const change of ["demote", "remove"] as const) {
    justSignedIn("owner");
    const { api, hands, server } = setup();
    await api.startMaintenance("survival", {}, false);
    let told = 0;
    const stop = api.connect((event) => event.type === "settings" && told++);
    expect(hands.guests(server())).toContain("Nachtfalter");
    await settle(change === "demote" ? api.changeAccount("a4", { admin: false, servers: { survival: "moderator" } }) : api.removeAccount("a4"));
    expect(hands.guests(server())).toEqual(["Mossfox", "Kupferkessel"]);
    expect((await api.maintenance("survival")).admins).toEqual(["Kupferkessel"]);
    expect(told).toBeGreaterThan(0);
    // Back as an admin, but the name is not.
    if (change === "demote") {
      await settle(api.changeAccount("a4", { admin: true, servers: {} }));
      expect((await api.accounts())[3]).toMatchObject({ admin: true, minecraftName: undefined });
    }
    expect(await settle(api.setMinecraftName("Nachtfalter"))).toBe(true);
    stop();
  }
});
