import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { USUAL_LINK } from "../joinLinks";
import { ConfirmError } from "./confirm";
import { createSample } from "./sample";
import type { Api, ServerEvent } from "./types";

const KEY = "specula-sample-session";
const as = (name: string, typedAt = Date.now()) => localStorage.setItem(KEY, JSON.stringify({ name, admin: name === "admin", servers: { mira: { survival: "moderator" }, jonas: { survival: "helper" } }[name] ?? {}, typedAt }));

let api: Api;
let hands: ReturnType<typeof createSample>["hands"];
/** Every Map and Set the sample made: a new store is in here without a word. */
let stores: Iterable<unknown>[];

beforeEach(() => {
  // Nobody comes or goes on their own.
  vi.spyOn(Math, "random").mockReturnValue(0.99);
  stores = [];
  const { Map: RealMap, Set: RealSet } = globalThis;
  vi.stubGlobal("Map", class<K, V> extends RealMap<K, V> { constructor(from?: Iterable<readonly [K, V]>) { super(from); stores.push(this); } });
  vi.stubGlobal("Set", class<T> extends RealSet<T> { constructor(from?: Iterable<T>) { super(from); stores.push(this); } });
  as("admin");
  ({ api, hands } = createSample());
});
afterEach(() => {
  hands.end();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const server = (id: string) => hands.servers().find((s) => s.id === id)!;
/** Where a word is left, as paths, past the console: its lines are Minecraft's own. */
const left = (...words: string[]) => {
  const found: string[] = [];
  const walk = (value: unknown, path: string) => {
    if (typeof value === "string") return void (words.some((word) => value.toLowerCase().includes(word.toLowerCase())) && found.push(path));
    const known = value instanceof Map || value instanceof Set || Array.isArray(value) || (value && Object.getPrototypeOf(value) === Object.prototype);
    if (!known || "source" in (value as object)) return;
    const entries = value instanceof Map ? [...value].flatMap(([key, one]) => [["key", key], [key, one]]) : value instanceof Set ? [...value].map((one, i) => [i, one]) : Object.entries(value as object);
    for (const [key, one] of entries) walk(one, `${path}/${typeof key === "string" ? key : "?"}`);
  };
  stores.forEach((store) => walk(store, "store"));
  walk(hands.servers(), "servers");
  return found;
};
const log = async () => (await api.activity({})).entries;
const all = async () => JSON.stringify([hands.servers(), ...await Promise.all(hands.servers().map((s) => api.maintenance(s.id))), await log()]);

test("someone on two servers is gone everywhere at once, whatever the letter case", async () => {
  await api.startMaintenance("survival", { players: ["OXID4TE", "Kupferkessel"], message: "" }, false);
  await api.startMaintenance("creative", { players: ["oxid4te"], message: "" }, false);
  hands.change("creative", {
    whitelist: ["OXID4TE", "lena_baut"],
    requests: [{ id: "x1", name: "Oxid4te", discord: null, at: 1 }, { id: "x2", name: "Another", discord: "oxid", at: 1 }, { id: "x3", name: "Keeps", discord: "keeps", at: 1 }],
    reports: [{ id: "y1", from: "discord", player: "Keeps", discord: null, by: "oxid", at: 1, text: "Hi" }, { id: "y2", from: "discord", player: "Keeps", discord: null, by: "keeps", at: 1, text: "Hi" }, { id: "y3", from: "page", player: "Keeps", discord: null, by: "OXID4te", at: 1, text: "Hi" }],
  });
  await api.ban("survival", "oXid4te", "Lava", 3_600_000, { name: "oxid", server: "Mossfox & Friends" });
  await api.unban("survival", "oxid4te");
  const answer = hands.askByLink("modded", "oxid4TE");
  const hours = await api.playHours("survival");
  const older = await log();
  expect(new Set(left("oxid").map((path) => path.split("/")[0]))).toEqual(new Set(["store", "servers"]));

  const events: ServerEvent[] = [];
  const stop = api.connect((event) => events.push(event));
  events.length = 0;
  await api.forgetPlayer("OxId4tE");
  stop();

  expect(left("oxid")).toEqual([]);
  for (const id of ["survival", "creative", "modded"]) expect(await api.player(id, "oxid4te"), id).toBeNull();
  expect(await api.joinAnswer(answer)).toBeNull();
  expect(server("creative")).toMatchObject({ whitelist: ["lena_baut"], requests: [{ id: "x3" }], reports: [{ id: "y2" }] });
  expect(server("survival").reports!.map((r) => r.id)).toEqual(["p1"]);
  expect((await api.maintenance("survival")).players).toEqual(["Kupferkessel"]);
  // The chart only counts.
  expect(await api.playHours("survival")).toEqual(hours);
  const told = events.map((event) => ("server" in event ? event.server.id : "serverId" in event ? `${event.type} ${event.serverId}` : event.type));
  expect(told).toEqual(["survival", "creative", "modded", "settings survival", "settings creative", "activity"]);
  expect(JSON.stringify(events)).not.toMatch(/oxid/i);
  const [entry, ...rest] = await log();
  // What was done stays readable, only its link to a page is gone.
  expect(rest.map(({ id, kind }) => [id, kind])).toEqual(older.slice(0, -1).map(({ id, kind }) => [id, kind]));
  expect(rest).toContainEqual(expect.objectContaining({ kind: "banned", player: "oXid4te" }));
  expect(entry).toEqual({ kind: "playerForgotten", id: entry.id, at: entry.at, by: { id: "a4", name: "admin" }, server: null });
});

test("a running ban stays with its reason, its end and Discord, and is all their page shows", async () => {
  const before = server("survival").banned;
  await api.forgetPlayer("XX_griefer_xx");
  expect(server("survival").banned).toEqual(before);
  expect(server("survival").discordNames.some((d) => d.discord === "grief3r")).toBe(false);
  expect(await api.player("survival", "xX_griefer_Xx")).toEqual({ name: "xX_griefer_Xx", discord: null, played: null, listed: null, marks: [expect.objectContaining({ action: "ban", reason: "Took apart three houses at spawn", until: before[0].until, lifted: null })], onlyBan: true });
  // On the page of a moderator there is no button that would need it.
  as("mira");
  expect(await api.player("survival", "xX_griefer_Xx")).not.toHaveProperty("onlyBan");
  as("admin");
  // Nothing more to delete, so nothing more in the log.
  const top = (await log())[0].id;
  await api.forgetPlayer("xX_griefer_Xx");
  expect((await log())[0].id).toBe(top);
  // It still counts for the person behind it, under any name.
  hands.invites.set("theirs", { server: "survival", discord: "grief3r", until: 0, used: false });
  expect(await api.requestJoin("theirs", "Somebody", "")).toBe("refused");
  await api.unban("survival", "xX_griefer_Xx");
  expect(await api.requestJoin("theirs", "Somebody", "")).toBe("sent");
  expect(await api.player("survival", "xX_griefer_Xx")).toBeNull();
  hands.change("survival", { requests: [] });
  hands.invites.clear();
  expect(left("griefer", "grief3r")).toEqual([]);
});

test("a ban in Discord that still waits is done after it, and nothing of it is left once it ends", async () => {
  await api.ban("survival", "PixelPaula", "", null, { name: "paula.px", server: "Mossfox & Friends" });
  await api.forgetPlayer("PixelPaula");
  await vi.waitFor(() => expect(server("survival").banned[0]).toMatchObject({ player: "PixelPaula", discord: "done" }), 3000);
  await api.unban("survival", "PixelPaula");
  expect(left("paula")).toEqual([]);
});

test("put on the whitelist in the game during that ban, they stay on it once it ends", async () => {
  await api.forgetPlayer("xX_griefer_Xx");
  await expect(api.allow("survival", "xX_griefer_Xx")).rejects.toMatchObject({ code: "banned" });
  hands.change("survival", { whitelist: ["xX_griefer_Xx", ...server("survival").whitelist] });
  await api.unban("survival", "xX_griefer_Xx");
  expect(server("survival").whitelist[0]).toBe("xX_griefer_Xx");
  expect(await api.player("survival", "xX_griefer_Xx")).toMatchObject({ marks: [] });
});

test("someone who only asked to join goes too, an admin's own name in the game stays", async () => {
  await api.forgetPlayer("haselmaus");
  expect(server("survival").requests.map((r) => r.id)).toEqual(["r2", "r3"]);
  await api.setMinecraftName("Birkenrinde");
  await api.forgetPlayer("Birkenrinde");
  expect(await api.session()).toMatchObject({ account: { minecraftName: "Birkenrinde" } });
  expect(await api.player("survival", "Birkenrinde")).toBeNull();
});

test("it is refused without the right, for an unknown name, with an old password and while they play, and nothing is gone", async () => {
  const before = await all();
  const tried = async (name: string) => {
    const error = await api.forgetPlayer(name).then(() => null, (one: Error) => one);
    const { name: who } = JSON.parse(localStorage.getItem(KEY) || '{"name":""}');
    as("admin");
    expect(await all(), `${who} ${name}`).toBe(before);
    return error;
  };
  as("mira");
  expect(await tried("oxid4te")).toMatchObject({ message: "Not allowed" });
  as("jonas");
  expect(await tried("oxid4te")).toMatchObject({ message: "Not allowed" });
  localStorage.setItem(KEY, "");
  expect(await tried("oxid4te")).toMatchObject({ message: "Not allowed" });
  as("admin", 0);
  expect(await tried("oxid4te")).toBeInstanceOf(ConfirmError);
  as("admin", 0);
  // No question for the password when it would not work anyway.
  expect(await tried("TINKERTOM")).toMatchObject({ message: "They are playing on Survival" });
  expect(await tried("Nobody_1")).toMatchObject({ code: "unknown" });
  expect(await tried(undefined as never)).toBeInstanceOf(Error);
});

test("of two admins at once the second one hears that nobody is left", async () => {
  const both = await Promise.allSettled([api.forgetPlayer("PixelPaula"), api.forgetPlayer("pixelpaula")]);
  expect(both.map(({ status }) => status)).toEqual(["fulfilled", "rejected"]);
  expect((await log()).filter((e) => e.kind === "playerForgotten")).toHaveLength(1);
});

test("the pages of others who used a link stay", async () => {
  const [theirs, other] = [hands.askByLink("survival", "Wanda"), hands.askByLink("survival", "Wanderfalke")];
  hands.makeLink("survival", USUAL_LINK);
  await api.forgetPlayer("wanda");
  expect([await api.joinAnswer(theirs), await api.joinAnswer(other)]).toEqual([null, expect.objectContaining({ status: "waiting" })]);
});

test("whoever is kept anywhere has a page for an admin and can be forgotten: by Discord name, on an answer page, picked for maintenance", async () => {
  await api.answerRequest("survival", "r1", true);
  await api.disallow("survival", "Haselmaus");
  const answer = hands.askByLink("survival", "Linkling", false);
  await api.startMaintenance("creative", { players: ["Gastspieler"], message: "" }, false);
  const nothing = { played: null, listed: null, marks: [] };
  expect(await api.player("survival", "haselmaus")).toEqual({ name: "Haselmaus", discord: "haselmaus", ...nothing });
  expect(await api.player("survival", "linkling")).toEqual({ name: "Linkling", discord: null, ...nothing });
  // The way there: their name in the activity log is a link.
  hands.act("mira", { kind: "declined", player: "Linkling" }, "survival");
  const there = async () => (await log()).find((entry) => entry.kind === "declined")!.playerThere;
  expect(await there()).toBe(true);
  expect(await api.player("creative", "gastspieler")).toEqual({ name: "Gastspieler", discord: null, ...nothing });
  as("mira");
  expect([await api.player("survival", "Linkling"), await api.player("survival", "Haselmaus")]).toEqual([null, expect.objectContaining({ discord: "haselmaus" })]);
  as("jonas");
  expect(await api.player("survival", "Haselmaus")).toBeNull();
  as("admin");
  for (const name of ["hASELMAUS", "linkLING", "gastSPIELER"]) await api.forgetPlayer(name);
  expect(await api.joinAnswer(answer)).toBeNull();
  expect(await there()).toBe(false);
  expect(left("haselmaus", "linkling", "gastspieler")).toEqual([]);
  for (const name of ["Haselmaus", "Linkling", "Gastspieler"]) await expect(api.forgetPlayer(name), name).rejects.toMatchObject({ code: "unknown" });
});

test("off the whitelist without ever a visit nothing of them is kept", async () => {
  await api.allow("creative", "Birkenrinde");
  await api.disallow("creative", "Birkenrinde");
  await api.disallow("survival", "Birkenrinde");
  expect(await api.player("creative", "Birkenrinde")).toBeNull();
  await expect(api.forgetPlayer("Birkenrinde")).rejects.toMatchObject({ code: "unknown" });
});

test("who only asked goes with their Discord person, but whoever asks under the name of a known player keeps their reports", async () => {
  hands.invites.set("theirs", { server: "survival", discord: "wanda.w", until: Date.now() + 60_000, used: false });
  expect(await api.requestJoin("theirs", "Wandervogel", "")).toBe("sent");
  const by = (id: string, name: string) => ({ id, from: "discord" as const, player: "TinkerTom", discord: null, by: name, at: 1, text: "Hi" });
  // Nobody is known behind the name on this one, only on the others.
  hands.change("creative", { reports: [by("y1", "wanda.w"), by("y2", "stranger")], requests: [{ id: "x2", name: "oxid4te", discord: "stranger", at: 1 }] });
  hands.change("survival", { requests: [{ id: "x1", name: "oxid4te", discord: "stranger", at: 1 }, ...server("survival").requests] });
  await api.forgetPlayer("wandervogel");
  expect(hands.invites.has("theirs")).toBe(false);
  expect(server("creative").reports!.map((r) => r.id)).toEqual(["y2"]);
  await api.forgetPlayer("oxid4te");
  expect(server("survival").requests.some((r) => r.id === "x1")).toBe(false);
  expect(server("creative").reports!.map((r) => r.id)).toEqual(["y2"]);
});

test("a name typed on the report page counts as one in the game, never as one in Discord", async () => {
  const report = (id: string, from: "discord" | "page", by: string) => ({ id, from, player: "TinkerTom", discord: null, by, at: 1, text: "Hi" });
  // oxid is the Discord name of oxid4te, and anyone can type it. Someone else is called oxid4te in Discord.
  hands.change("creative", { reports: [report("y1", "page", "oxid"), report("y2", "page", "OXID4te"), report("y3", "discord", "oxid"), report("y4", "discord", "oxid4te")] });
  await api.forgetPlayer("oxid4te");
  expect(server("creative").reports!.map((r) => r.id)).toEqual(["y1", "y4"]);
});

test("whoever only typed their name on the report page has a page for an admin and can be forgotten, and mods and a restore stay", async () => {
  hands.setPages("survival", { report: { public: true } });
  expect(await api.report("survival", { by: "Waldkauz", player: "TinkerTom", text: "Took my boat" })).toBe("sent");
  await api.uploadMod("creative", new File(["x"], "waldlicht-1.0.jar"), { replace: false, onProgress: () => {}, signal: new AbortController().signal });
  const old = server("creative").backups[0];
  await api.restoreBackup("creative", old.id);
  // The search looks into what they keep, too.
  expect([left("waldkauz"), left("waldlicht")]).toEqual([[expect.stringMatching(/^servers\/.*by$/)], expect.arrayContaining([expect.stringMatching(/^store\/creative\/mods\//)])]);
  expect(await api.player("survival", "waldKAUZ")).toEqual({ name: "Waldkauz", discord: null, played: null, listed: null, marks: [] });
  as("mira");
  expect(await api.player("survival", "Waldkauz")).toBeNull();
  as("admin");
  await api.forgetPlayer("WALDkauz");
  await vi.waitFor(() => expect(server("creative").restored).toEqual({ of: old.at, worked: true }), 5000);
  expect(left("waldkauz")).toEqual([]);
  expect(server("creative").mods!.map(({ name }) => name)).toContain("waldlicht-1.0.jar");
  await expect(api.forgetPlayer("Waldkauz")).rejects.toMatchObject({ code: "unknown" });
}, 10_000);

test("the time of a decline goes with the player, and with the server", async () => {
  const link = () => hands.invites.set("theirs", { server: "survival", discord: "wanda.w", until: Date.now() + 60_000, used: false });
  const ask = async (name: string, accept: boolean) => {
    link();
    expect(await api.requestJoin("theirs", name, "")).toBe("sent");
    await api.answerRequest("survival", server("survival").requests.find((r) => r.name === name)!.id, accept);
  };
  await ask("Wandervogel", true);
  await ask("Wander2", false);
  link();
  expect(await api.invite("theirs")).toMatchObject({ status: "expired" });
  await api.forgetPlayer("Wandervogel");
  expect(left("wanda.w")).toEqual([]);
  link();
  expect(await api.invite("theirs")).toMatchObject({ status: "open" });

  await ask("Wander3", false);
  hands.invites.clear();
  expect(left("wanda.w")).toContain("store/survival/key");
  hands.change("survival", { state: "offline", online: [] });
  await api.removeServer("survival");
  expect(left("wanda.w")).not.toContain("store/survival/key");
}, 20_000);
