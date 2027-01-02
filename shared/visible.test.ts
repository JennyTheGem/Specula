import { expect, test } from "vitest";
import type { DiscordBot } from "./bot.ts";
import type { Account } from "./contract.ts";
import type { Server, ServerEvent } from "./server.ts";
import { botFor, eventFor, mayBanThere, mayTie, serverFor } from "./visible.ts";

const account = (access: Partial<Pick<Account, "admin" | "servers">>): Account => ({ id: "a", name: "someone", ownPassword: true, admin: false, servers: {}, ...access }) as Account;
const helper = account({ servers: { survival: "helper" } });
const moderator = account({ servers: { survival: "moderator" } });
const admin = account({ admin: true });
const serverAdmin = account({ servers: { survival: "admin", creative: "helper" } });
const stranger = account({ servers: { creative: "moderator" } });

/** Nothing in it is what stands there without the right. */
const SERVER: Server = {
  id: "survival",
  name: "Survival",
  type: "Fabric",
  version: "1.21.11",
  world: { type: "Fabric", version: "1.21.8" },
  address: "mc.example.org",
  accent: "#336699",
  icon: "/api/icon",
  state: "online",
  since: 1,
  trouble: "unclean",
  restartAfterCrash: true,
  nextTryAt: 9,
  stopOnLowDisk: false,
  restartNeeded: true,
  maxPlayers: 20,
  memory: { used: 1, limit: 4, saved: 4 },
  cpu: 5,
  online: [{ name: "Mossfox", joinedAt: 1 }],
  onlineKnown: true,
  whitelist: ["Mossfox"],
  banned: [{ player: "Birkenrinde", until: null, reason: "" }],
  operators: ["Mossfox"],
  requests: [{ id: "r", name: "Finn", discord: "finn", at: 1 }],
  links: [{ id: "l", name: "Forum", by: "mira", at: 1, until: 2, uses: 1, used: 0, direct: false, note: "required" }],
  joinNote: "required",
  reports: [{ id: "p", from: "discord", player: "Mossfox", discord: null, by: "finn", at: 1, text: "took my boat" }],
  discordBans: "Our server",
  discordNames: [{ player: "Mossfox", discord: "mossfox" }],
  backups: [{ id: "b", at: 1, size: 1, automatic: true, ran: { type: "Fabric", version: "1.21.11" } }],
  backingUp: true,
  restoring: { id: "b", at: 1 },
  restored: { of: 1, worked: true },
  map: "/map",
  countdown: { action: "restart", until: 9, message: "" },
  maintenance: { since: 1, always: { operators: true, admins: true } },
  commands: [{ id: "c", name: "day", command: "time set day" }],
  nextJob: { action: "backup", at: 9, timeZone: "Europe/Berlin" },
  mods: [{ name: "better-lanterns-2.1.0.jar", size: 1, on: true }],
};
const HELPER = ["id", "name", "type", "version", "address", "accent", "icon", "state", "since", "trouble", "restartAfterCrash", "nextTryAt", "restartNeeded", "maxPlayers", "memory", "cpu", "online", "onlineKnown", "requests", "map", "countdown", "maintenance"];
const MODERATOR = [...HELPER, "whitelist", "banned", "links", "joinNote", "reports", "discordBans", "discordNames"];

/** The names of the fields that came through as they are. */
const filled = (who: Account) => Object.entries(serverFor(who, SERVER)!).filter(([key, value]) => value === SERVER[key as keyof Server]).map(([key]) => key).sort();

test("each role gets exactly the fields of its list, and the rest is empty", () => {
  expect(filled(helper)).toEqual([...HELPER].sort());
  expect(filled(moderator)).toEqual([...MODERATOR].sort());
  expect(filled(admin)).toEqual(Object.keys(SERVER).sort());
  const nothing = { stopOnLowDisk: true, world: null, operators: [], backups: [], backingUp: false, restoring: null, restored: null, commands: [], nextJob: null, mods: null };
  expect(serverFor(moderator, SERVER)).toEqual({ ...SERVER, ...nothing });
  expect(serverFor(helper, SERVER)).toEqual({ ...SERVER, ...nothing, whitelist: [], banned: [], links: [], joinNote: null, reports: null, discordBans: null, discordNames: [] });
  expect(serverFor(stranger, SERVER)).toBeNull();
  // Exactly what an overall admin gets of the own server, of another one what the role there gives.
  expect(serverFor(serverAdmin, SERVER)).toEqual(serverFor(admin, SERVER));
  expect(serverFor(serverAdmin, { ...SERVER, id: "creative" })).toEqual({ ...serverFor(helper, SERVER), id: "creative" });
  expect(serverFor(serverAdmin, { ...SERVER, id: "modded" })).toBeNull();
  expect(["survival", "creative"].map((id) => serverFor(serverAdmin, { ...SERVER, id })!.operators)).toEqual([["Mossfox"], []]);
});

test("a field that is not in the table reaches nobody", () => {
  const more = { ...SERVER, rconPassword: "secret" };
  for (const who of [helper, moderator, serverAdmin, admin]) expect(Object.keys(serverFor(who, more)!).sort()).toEqual(Object.keys(SERVER).sort());
});

test("each event reaches only who may hear it, and an unknown one nobody", () => {
  const about = { serverId: "survival" };
  const events: [ServerEvent, string][] = [
    [{ type: "server", server: SERVER }, "helper moderator serverAdmin admin"],
    [{ type: "removed", ...about }, "helper moderator serverAdmin admin"],
    [{ type: "usage", ...about, memory: 1, cpu: 1 }, "helper moderator serverAdmin admin"],
    [{ type: "usage", serverId: "creative", memory: 1, cpu: 1 }, "stranger serverAdmin admin"],
    [{ type: "log", ...about, lines: [] }, "serverAdmin admin"],
    [{ type: "settings", ...about }, "serverAdmin admin"],
    [{ type: "server", server: { ...SERVER, id: "creative" } }, "stranger serverAdmin admin"],
    [{ type: "removed", serverId: "creative" }, "stranger serverAdmin admin"],
    [{ type: "log", serverId: "creative", lines: [] }, "admin"],
    [{ type: "settings", serverId: "creative" }, "admin"],
    [{ type: "removed", serverId: "modded" }, "admin"],
    [{ type: "settings", serverId: "modded" }, "admin"],
    [{ type: "activity" }, "admin"],
    [{ type: "calls" }, "admin"],
    [{ type: "skins", on: false }, "stranger helper moderator serverAdmin admin"],
    [{ type: "discord" }, "serverAdmin admin"],
    [{ type: "owner", id: "a" }, "admin"],
    [{ type: "ownCopy", problem: "full" }, "admin"],
    [{ type: "disk", disk: { level: "low", free: 1, servers: [] } }, "admin"],
    [{ type: "accounts" }, "admin"],
    [{ type: "minecraftName", name: null }, "admin"],
    [{ type: "sessions" }, "stranger helper moderator serverAdmin admin"],
    [{ type: "password", own: true }, "stranger helper moderator serverAdmin admin"],
    [{ type: "ended" }, "stranger helper moderator serverAdmin admin"],
    [{ type: "ready" }, "stranger helper moderator serverAdmin admin"],
    [{ type: "lost" }, "stranger helper moderator serverAdmin admin"],
    ...["secret", "constructor", "__proto__"].map((type): [ServerEvent, string] => [{ type } as never, ""]),
  ];
  const people = Object.entries({ stranger, helper, moderator, serverAdmin, admin });
  for (const [event, who] of events) expect([event.type, people.filter(([, one]) => eventFor(one, event)).map(([name]) => name).join(" ")]).toEqual([event.type, who]);
  // Cut down on the way too.
  expect(eventFor(helper, { type: "server", server: SERVER })).toEqual({ type: "server", server: serverFor(helper, SERVER) });
});

const guild = (id: string, servers: string[]) => ({ id, name: `Discord ${id}`, servers, mayBan: true, mayGiveRoles: false, channels: [{ id: "1", name: "general", category: null, open: true }], roles: [{ id: "2", name: "Player", canGive: true, power: false }] });
const BOT: DiscordBot = { tokenSetAt: 5, state: "online", name: "Specula", applicationId: "9", isPublic: true, hasAddress: false, guilds: [guild("shared", ["creative", "survival", "modded"]), guild("other", ["creative"]), guild("empty", [])] };

test("an overall admin gets the whole bot, who manages a server only the Discord servers of that, everyone else nothing", () => {
  expect(botFor(admin, BOT)).toEqual(BOT);
  expect(botFor(serverAdmin, BOT)).toEqual({ ...BOT, isPublic: null, guilds: [guild("shared", ["survival"])] });
  // Admin of a server that is in none.
  expect(botFor(account({ servers: { skyblock: "admin" } }), BOT)).toEqual({ ...BOT, isPublic: null, guilds: [] });
  for (const who of [helper, moderator, stranger, account({})]) expect(botFor(who, BOT)).toBeNull();
  for (const who of [admin, serverAdmin, helper]) expect(botFor(who, null)).toBeNull();
});

test("nothing in that answer tells of another Minecraft server, nor what a later field may hold", () => {
  const more = { ...BOT, servers: 3, guilds: BOT.guilds.map((one) => ({ ...one, others: ["modded"] })) };
  const answer = JSON.stringify(botFor(serverAdmin, more));
  for (const word of ["creative", "modded", "other", '"servers":3', "empty"]) expect([word, answer.includes(word)]).toEqual([word, false]);
});

test("who manages only the server keeps its Discord server or unties it, and an overall admin picks any", () => {
  const all = [["a", "a"], [null, "a"], [null, null], ["b", "a"], ["a", null]] as const;
  const may = (who: Account, server = "survival") => all.map(([next, before]) => mayTie(who, server, next, before));
  expect(may(admin)).toEqual([true, true, true, true, true]);
  expect(may(serverAdmin)).toEqual([true, true, true, false, false]);
  for (const who of [moderator, helper, stranger]) expect(may(who)).toEqual(all.map(() => false));
  expect(may(serverAdmin, "creative")).toEqual(all.map(() => false));
});

test("who manages only the server keeps the switch for bans in Discord or turns it off, and only an overall admin turns it on", () => {
  const all = [[true, false], [true, true], [false, true], [false, false]] as const;
  const may = (who: Account, server = "survival") => all.map(([on, before]) => mayBanThere(who, server, on, before));
  expect(may(admin)).toEqual([true, true, true, true]);
  expect(may(serverAdmin)).toEqual([false, true, true, true]);
  for (const who of [moderator, helper, stranger]) expect(may(who)).toEqual(all.map(() => false));
  expect(may(serverAdmin, "creative")).toEqual(all.map(() => false));
});
