import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { createSample } from "./sample";
import { own } from "./testOwn";
import type { Api, Role, ServerEvent, SettingsChanges } from "./types";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  localStorage.clear();
});

function setup(name = "nora") {
  const { api, hands } = createSample(() => {});
  hands.saveSession(name);
  const settle = async (work: Promise<unknown>) => (await Promise.all([work.catch((error: Error) => error.message), vi.advanceTimersByTimeAsync(1000)]))[0];
  return { api, hands, settle, save: (id: string, changes: SettingsChanges) => settle(api.saveSettings(id, changes)) };
}

/** Whom each call is for. A new one needs its line. any: who manages a server, whichever. own: no role counts. mainOwner: an admin is refused too. */
const FOR: Record<keyof Api, "overall" | "any" | "manage" | "players" | "answer" | "own" | "mainOwner"> = {
  session: "own", signIn: "own", signInCode: "own", confirmPassword: "own", signOut: "own", sessions: "own", endSession: "own", endOtherSessions: "own", changePassword: "own",
  setupAccess: "own", sendSetupCode: "own", finishSetup: "own", face: "own", connect: "own",
  status: "own", map: "own", reportPage: "own", report: "own", invite: "own", requestJoin: "own", joinAnswer: "own",
  setMinecraftName: "overall", accounts: "overall", addAccount: "overall", changeAccount: "overall", removeAccount: "overall", activity: "overall", calls: "overall", saveCalls: "overall", setDiscordToken: "mainOwner", removeDiscordToken: "mainOwner", addServer: "overall", removeServer: "overall", forgetPlayer: "overall",
  handOver: "mainOwner", giveOwner: "mainOwner", takeOwner: "mainOwner", giveUpOwner: "mainOwner",
  setupInfo: "any", discord: "any",
  start: "manage", stop: "manage", restart: "manage", plan: "manage", cancelPlan: "manage", announce: "manage", setRestartAfterCrash: "manage", maintenance: "manage", startMaintenance: "manage", endMaintenance: "manage", settings: "manage", saveSettings: "manage",
  command: "manage", saveCommand: "manage", removeCommand: "manage", deop: "manage", uploadMod: "manage", switchMod: "manage", removeMod: "manage", createBackup: "manage", restoreBackup: "manage", deleteBackup: "manage", backupLink: "manage", uploadBackground: "manage",
  playHours: "players", kick: "players", ban: "players", unban: "players", allow: "players", disallow: "players", closeReport: "players", makeLink: "players", endLink: "players",
  player: "answer", answerRequest: "answer",
};
const NO = /^(Not allowed|forbidden|No server called \w+)$/;

test.each([
  ["admin", { survival: ["manage", "players", "answer"], creative: ["manage", "players", "answer"], modded: ["manage", "players", "answer"] }, ["overall", "any"]],
  ["nora", { survival: ["manage", "players", "answer"], creative: ["answer"], modded: [] }, ["any"]],
  ["jonas", { survival: ["answer"], creative: [], modded: [] }, []],
] as const)("every call of %s works or is refused by their role there", async (name, there, everywhere) => {
  const { api } = createSample();
  expect(Object.keys(FOR).toSorted()).toEqual(Object.keys(api).toSorted());
  for (const [id, rights] of Object.entries(there)) {
    const works: string[] = [];
    const calls = Object.entries(FOR).filter(([, needs]) => needs !== "own");
    for (const [call] of calls) {
      localStorage.clear();
      const { api, hands } = createSample();
      hands.saveSession(name);
      // Only the right counts here: what fails for another reason got past it.
      const work = Promise.resolve((api[call as keyof Api] as (...values: unknown[]) => unknown)(id, call === "saveSettings" ? {} : "Mossfox"));
      let why = "";
      work.catch((error: Error) => (why = error.message));
      await vi.advanceTimersByTimeAsync(1000);
      if (!NO.test(why)) works.push(call);
      hands.end();
    }
    expect([id, works]).toEqual([id, calls.filter(([, needs]) => ([...rights, ...everywhere] as string[]).includes(needs)).map(([call]) => call)]);
  }
});

test("an admin of one server saves its settings, but not its limits or another Discord server", async () => {
  const { api, hands, save } = setup();
  const before = await api.settings("survival");
  const guild = before.discord.guild!;
  for (const changes of [{ general: { memory: 5 } }, { general: { name: "Mine", cpu: null } }, { discord: { guild: "000000000000000002" } }]) expect([changes, await save("survival", changes)]).toEqual([changes, "Not allowed"]);
  expect(await api.settings("survival")).toEqual(before);
  expect(await save("creative", { general: { name: "Mine" } })).toBe("Not allowed");
  expect(await save("modded", { general: { name: "Mine" } })).toBe("No server called modded");

  expect(await save("survival", { general: { name: "Mine" }, discord: { guild } })).toMatchObject({ general: { name: "Mine" }, discord: { guild } });
  expect(await save("survival", { discord: { guild: null } })).toMatchObject({ discord: { guild: null } });
  expect(await save("survival", { discord: { guild } })).toBe("Not allowed");
  hands.saveSession("admin");
  expect(await save("survival", { discord: { guild } })).toMatchObject({ discord: { guild } });
});

test("bans in Discord end with the connection, and an admin of one server cannot switch them on again", async () => {
  const { api, hands, save } = setup();
  const { guild } = (await api.settings("survival")).discord;
  expect(await save("survival", { discord: { guild, ban: true } })).toMatchObject({ discord: { ban: true } });
  expect(await save("survival", { discord: { guild: null, ban: true } })).toMatchObject({ discord: { guild: null, ban: false } });
  expect(await save("survival", { discord: { ban: true } })).toBe("Not allowed");
  hands.saveSession("admin");
  expect(await save("survival", { discord: { guild } })).toMatchObject({ discord: { guild, ban: false } });
  hands.saveSession("nora");
  for (const discord of [{ ban: true }, { guild, ban: true }]) expect(await save("survival", { discord })).toBe("Not allowed");
});

test("they get the bot without the Discord servers of others, and what the settings page needs", async () => {
  const { api, hands } = setup();
  expect((await api.discord())!.guilds.map(({ name, servers }) => [name, servers])).toEqual([["Mossfox & Friends", ["survival"]]]);
  expect(await api.setupInfo()).toHaveProperty("timeZone");
  hands.saveSession("mira");
  await expect(api.discord()).rejects.toThrow("Not allowed");
  await expect(api.setupInfo()).rejects.toThrow("Not allowed");
  hands.saveSession("admin");
  expect((await api.discord())!.guilds).toHaveLength(2);
});

test("nothing about the whole install is theirs", async () => {
  const { api, settle } = setup();
  const calls = { accounts: () => api.accounts(), activity: () => api.activity({}), remove: () => api.removeServer("survival"), forget: () => api.forgetPlayer("Mossfox"), name: () => api.setMinecraftName("Nora") };
  for (const [what, call] of Object.entries(calls)) expect([what, await settle(call())]).toEqual([what, "Not allowed"]);
  for (const call of [() => api.setDiscordToken("a.b.c"), () => api.removeDiscordToken()]) expect(await settle(call())).toBe("forbidden");
});

test("a player's page never tells them of other servers", async () => {
  const { api, hands, settle } = setup();
  // Only an operator: nothing else is kept about them anywhere.
  hands.change("survival", { operators: ["Eulenspiegel"] });
  const theirs = await api.player("survival", "eulenspiegel");
  expect(theirs).toMatchObject({ name: "Eulenspiegel" });
  expect(theirs).not.toHaveProperty("onlyBan");
  hands.saveSession("admin");
  expect(await api.player("survival", "eulenspiegel")).toMatchObject({ onlyBan: true });
  // Only picked for maintenance, so the name is kept without being a player's.
  await settle(api.startMaintenance("survival", { players: ["Wanderfalke"] }, false));
  expect(await api.player("survival", "Wanderfalke")).toMatchObject({ name: "Wanderfalke" });
  hands.saveSession("nora");
  expect(await api.player("survival", "Wanderfalke")).toBeNull();
});

test("an account keeps the admin role of one server, also a new one, and a made up role is refused", async () => {
  const { api, settle } = setup("admin");
  const roles = async (name: string) => (await api.accounts()).find((one) => one.name === name)?.servers;
  await settle(own(api).confirmPassword("long enough"));
  await settle(api.addAccount({ name: "nils", password: "another long one", admin: false, servers: { creative: "admin" } }));
  await settle(api.changeAccount("a3", { servers: { survival: "admin" } }));
  expect([await roles("nils"), await roles("jonas")]).toEqual([{ creative: "admin" }, { survival: "admin" }]);
  expect(await settle(api.changeAccount("a3", { servers: { survival: "owner" as Role } }))).toBe("invalid");
  expect(await roles("jonas")).toEqual({ survival: "admin" });
});

test("a name that a server has whom they do not see is refused as taken, before anything is saved", async () => {
  const { api, save } = setup();
  const before = await api.settings("survival");
  expect(await save("survival", { general: { name: " MODDED ", accent: "#ff0000" } })).toBe("taken");
  expect(await save("survival", { general: { name: "" } })).not.toBe("taken");
  expect(await api.settings("survival")).toEqual(before);
});

test("the role lasts over a reload, and live data stays with it", async () => {
  setup();
  const { api } = createSample(() => {});
  const events: ServerEvent[] = [];
  api.connect((event) => events.push(event))();
  expect(await api.session()).toMatchObject({ account: { name: "nora", admin: false, servers: { survival: "admin", creative: "helper" } } });
  const told = (type: ServerEvent["type"]) => events.flatMap((event) => (event.type !== type ? [] : [event.type === "server" ? event.server.id : "serverId" in event ? event.serverId : type]));
  expect(told("server")).toEqual(["survival", "creative"]);
  expect(told("log")).toEqual(["survival"]);
  expect(told("owner")).toEqual([]);
});
