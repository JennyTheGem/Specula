import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { isServerIcon } from "../../../shared/serverIcon.ts";
import { address, MAGIC, part, pngParts, testIcon } from "../../../shared/testIcon.ts";
import { TooOldError } from "./confirm";
import { createSample, createSampleApi } from "./sample";
import { createSampleDev } from "./sampleDev";
import { SAMPLE_SETUP_CODE } from "./sampleSetup";
import { own } from "./testOwn";
import type { Server, ServerEvent, SettingsChanges } from "./types";

const as = (name: string) => localStorage.setItem("specula-sample-session", name);
const justSignedIn = () => as(JSON.stringify({ name: "admin", admin: true, typedAt: Date.now() }));

beforeEach(() => {
  vi.useFakeTimers();
  justSignedIn();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function setup() {
  const api = createSampleApi();
  const servers = new Map<string, Server>();
  const log: string[] = [];
  api.connect((e) => {
    if (e.type === "server") servers.set(e.server.id, e.server);
    else if (e.type === "log") log.push(...e.lines.map((l) => l.message));
    else if (e.type === "removed") servers.delete(e.serverId);
  });
  // Keeps players from coming and going on their own.
  vi.spyOn(Math, "random").mockReturnValue(0.99);
  return { api, get: (id: string) => servers.get(id)!, log };
}

test("two starts are one start, and it settles once the server is online", async () => {
  const { api, get, log } = setup();
  const both = Promise.all([api.start("creative"), api.start("creative")]);
  expect(get("creative").state).toBe("starting");
  await vi.advanceTimersByTimeAsync(5000);
  await both;
  expect(get("creative").state).toBe("online");
  expect(log.filter((l) => l.startsWith("Done")).length).toBe(1);
});

test("a stop during a start waits for it, then stops", async () => {
  const { api, get } = setup();
  void api.start("creative");
  const stopped = api.stop("creative");
  await vi.advanceTimersByTimeAsync(10_000);
  await stopped;
  expect(get("creative").state).toBe("offline");
});

test("a ban removes the player everywhere, an accepted request lands on the whitelist", async () => {
  const { api, get } = setup();
  await api.ban("survival", "Mossfox", "");
  expect(get("survival").online.map((p) => p.name)).not.toContain("Mossfox");
  expect(get("survival").whitelist).not.toContain("Mossfox");
  expect(get("survival").banned[0]).toEqual({ player: "Mossfox", until: null, reason: "" });
  await api.answerRequest("survival", "r1", true);
  expect(get("survival").whitelist[0]).toBe("Haselmaus");
  expect(get("survival").requests.map((r) => r.id)).toEqual(["r2", "r3"]);
  expect(get("survival").discordNames[0]).toEqual({ player: "Haselmaus", discord: "haselmaus" });
  await expect(api.answerRequest("survival", "r1", false)).rejects.toMatchObject({ code: "gone" });
  await expect(api.kick("survival", "Mossfox", "")).rejects.toMatchObject({ code: "offline" });
});

test("while a ban lasts nobody puts the player on the whitelist or accepts them, also not the Discord person behind it", async () => {
  const { api, hands } = createSample();
  const get = (id: string) => hands.servers().find((one) => one.id === id)!;
  const ask = (name: string, discord: string) => hands.change("survival", { requests: [{ id: "late", name, discord, at: 1 }] });
  const before = get("survival").whitelist;
  for (const [name, discord] of [["XX_griefer_xx", "someone"], ["Waldkauz", "grief3r"]]) {
    ask(name, discord);
    await expect(api.answerRequest("survival", "late", true)).rejects.toMatchObject({ code: "banned" });
    expect(get("survival").requests.map(({ id }) => id)).toEqual(["late"]);
  }
  await expect(api.allow("survival", "XX_griefer_xx")).rejects.toMatchObject({ code: "banned" });
  expect(get("survival").whitelist).toEqual(before);
  await api.answerRequest("survival", "late", false);
  await api.unban("survival", "xX_griefer_Xx");
  await api.allow("survival", "xX_griefer_Xx");
  expect(get("survival").whitelist[0]).toBe("xX_griefer_Xx");
});

test("two answers to one request at once: the first one counts, the second hears that it is gone", async () => {
  const { api, get } = setup();
  const [first, second] = await Promise.allSettled([api.answerRequest("survival", "r1", true), api.answerRequest("survival", "r1", true)]);
  expect([first.status, second]).toMatchObject(["fulfilled", { status: "rejected", reason: { code: "gone" } }]);
  expect(get("survival").whitelist.filter((name) => name === "Haselmaus")).toHaveLength(1);
});

test("the dev tools let someone else be faster once, and let a banned player ask", async () => {
  const { api, dev } = createSampleDev();
  const server = () => dev.servers()[0];
  const [{ id, name }] = server().requests;
  dev.triggers.faster.run();
  await expect(api.answerRequest("survival", id, true)).rejects.toMatchObject({ code: "gone" });
  expect([server().requests.some((one) => one.id === id), server().whitelist.includes(name)]).toEqual([false, false]);
  const [player] = server().online;
  dev.triggers.faster.run();
  await expect(api.kick("survival", player.name, "")).rejects.toMatchObject({ code: "offline" });
  expect(server().online).not.toContainEqual(player);
  await api.kick("survival", server().online[0].name, "");
  dev.triggers.requestBanned.run(server());
  const [asked] = server().requests;
  expect(asked.name).toBe(server().banned[0].player);
  await expect(api.answerRequest("survival", asked.id, true)).rejects.toMatchObject({ code: "banned" });
  await api.answerRequest("survival", asked.id, false);
  // Not in the next sample.
  dev.triggers.faster.run();
  dev.reset();
  await api.answerRequest("survival", server().requests[0].id, true);
  expect(server().whitelist).toContain(name);
});

test("a name in other letter case is the same player", async () => {
  const { api, get } = setup();
  await api.answerRequest("survival", "r1", true);
  await api.allow("survival", "haselmaus");
  expect(get("survival").whitelist.filter((name) => name.toLowerCase() === "haselmaus")).toEqual(["haselmaus"]);
});

test("a limit changed during a start is kept", async () => {
  const { api, hands } = createSample();
  const started = api.start("creative");
  hands.change("creative", { memory: { used: 0, limit: 5, saved: 5 } });
  await vi.advanceTimersByTimeAsync(5000);
  await started;
  expect(hands.servers().find((s) => s.id === "creative")?.memory.limit).toBe(5);
});

test("the setup leaves one stopped server, and works once", async () => {
  const { api, hands } = createSample();
  api.start("creative").catch(() => {});
  hands.saveSession(null);
  hands.setup.send(SAMPLE_SETUP_CODE);
  const values = { user: "admin", password: "long enough", discordToken: "", eula: true, server: { name: "Creative", type: "Fabric" as const, version: "26.4.1", memory: 5 } };
  const done = api.finishSetup(values);
  await vi.advanceTimersByTimeAsync(10_000);
  await done;
  expect(hands.servers().map(({ id, state }) => [id, state])).toEqual([["creative", "offline"]]);
  expect((await api.accounts()).map((a) => a.name)).toEqual(["admin"]);
  await expect(api.finishSetup(values)).rejects.toThrow("forbidden");
});

test("a session that started in the meantime beats a setup and a sign in", async () => {
  const { api, hands } = createSample();
  hands.saveSession(null);
  hands.setup.send(SAMPLE_SETUP_CODE);
  const setupDone = api.finishSetup({ user: "owner", password: "long enough", discordToken: "", eula: true, server: { name: "New", type: "Fabric", version: "26.4.1", memory: 2 } }).catch((error: Error) => error.message);
  hands.saveSession("admin");
  await vi.advanceTimersByTimeAsync(5000);
  expect(await setupDone).toBe("forbidden");
  expect(hands.servers()).toHaveLength(3);

  hands.saveSession("");
  const signedIn = api.signIn("admin", "long enough").catch((error: Error) => error.message);
  hands.saveSession("jonas");
  await vi.advanceTimersByTimeAsync(500);
  expect(await signedIn).toContain("Another session");
  expect(hands.session()).toMatchObject({ account: { name: "jonas" } });
});

test("a reload keeps the access of an account", async () => {
  const { api } = setup();
  const added = api.addAccount({ name: "nils", password: "long enough", admin: false, servers: { survival: "helper" } });
  await vi.advanceTimersByTimeAsync(500);
  await added;
  const signedIn = api.signIn("nils", "long enough");
  await vi.advanceTimersByTimeAsync(500);
  await signedIn;
  expect(await createSampleApi().session()).toMatchObject({ account: { name: "nils", admin: false, servers: { survival: "helper" } } });
  as('{"name":"nils","servers":{"survival":"owner","constructor":"helper"}}');
  expect(await createSampleApi().session()).toMatchObject({ account: { admin: false, servers: {} } });
});

test("blocked storage keeps the session until a reload", async () => {
  const blocked = () => {
    throw new Error("blocked");
  };
  vi.spyOn(Storage.prototype, "getItem").mockImplementation(blocked);
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(blocked);
  const { hands } = createSample();
  hands.saveSession("jonas");
  expect(hands.session()).toMatchObject({ account: { id: "a3", name: "jonas", admin: false } });
});

test("a command to a stopped server fails", async () => {
  const { api } = setup();
  await expect(api.command("creative", "list")).rejects.toThrow("not running");
});

test("two presses make one backup, and it can be deleted", async () => {
  const { api, get } = setup();
  const both = Promise.all([api.createBackup("modded"), api.createBackup("modded")]);
  await vi.advanceTimersByTimeAsync(5000);
  await both;
  expect(get("modded").backups).toHaveLength(1);
  await api.deleteBackup("modded", get("modded").backups[0].id);
  expect(get("modded").backups).toEqual([]);
});

test("a backup stops a running server, and a start waits for the copy", async () => {
  const { api, get } = setup();
  const saved = api.createBackup("survival");
  await vi.advanceTimersByTimeAsync(1500);
  expect(get("survival").state).toBe("offline");
  const started = api.start("survival");
  await vi.advanceTimersByTimeAsync(1000);
  expect(get("survival").state).toBe("offline");
  await expect(api.removeServer("survival")).rejects.toThrow("busy");
  await vi.advanceTimersByTimeAsync(10_000);
  await Promise.all([saved, started]);
  expect(get("survival").state).toBe("online");
  expect(get("survival").backups).toHaveLength(8);
});

test("a backup copies only once a queued start is through as well", async () => {
  const { api } = setup();
  let copied: string | undefined;
  api.connect((e) => {
    if (e.type === "server" && e.server.id === "survival" && e.server.backups.length === 8) copied ??= e.server.state;
  });
  const all = Promise.all([api.stop("survival"), api.start("survival"), api.createBackup("survival")]);
  await vi.advanceTimersByTimeAsync(20_000);
  await all;
  expect(copied).toBe("offline");
});

test("a new server gets its own id, and only a stopped one can be removed", async () => {
  const { api, get } = setup();
  const added = Promise.all(["Süd Pol!", "Süd-Pol!"].map((name) => api.addServer({ name, type: "Fabric", version: "26.4.1", memory: 2 })));
  await vi.advanceTimersByTimeAsync(1000);
  await added;
  expect(get("sud-pol").state).toBe("offline");
  expect(get("sud-pol-2").name).toBe("Süd-Pol!");
  await expect(Promise.all([api.addServer({ name: "Small", type: "Fabric", version: "26.4.1", memory: 1 }), vi.advanceTimersByTimeAsync(1000)])).rejects.toThrow("memory");
  await expect(api.removeServer("survival")).rejects.toThrow("running");
  await api.removeServer("sud-pol");
  expect(get("sud-pol")).toBeUndefined();
  // Its old folder is still there.
  const again = api.addServer({ name: "Süd Pol", type: "Fabric", version: "26.4.1", memory: 2 });
  await vi.advanceTimersByTimeAsync(1000);
  await again;
  expect(get("sud-pol")).toBeUndefined();
  expect(get("sud-pol-3").state).toBe("offline");
});

test("the dev tools trigger past the rights, the api keeps them, and a reset leaves a running start behind", async () => {
  const { api, dev } = createSampleDev();
  const seen = new Map<string, Server>();
  const connect = () => api.connect((e) => void (e.type === "server" && seen.set(e.server.id, e.server)));
  const server = (id: string) => dev.servers().find((s) => s.id === id)!;
  vi.spyOn(Math, "random").mockReturnValue(0.99);
  dev.lookAs("helper");
  connect();
  dev.triggers.crash.run(server("survival"));
  expect(seen.get("survival")).toMatchObject({ state: "crashed", online: [], map: null });
  dev.triggers.requestNote.run(server("survival"));
  expect(seen.get("survival")!.requests).toHaveLength(4);
  expect(seen.get("survival")!.requests[0].note).toBeTruthy();
  await expect(api.start("survival")).rejects.toThrow("Not allowed");

  dev.lookAs("admin");
  dev.triggers.online.run(server("creative"));
  expect(server("creative").state).toBe("starting");
  dev.reset();
  connect();
  await vi.advanceTimersByTimeAsync(10_000);
  expect(server("creative").state).toBe("offline");
  expect(seen.get("creative")!.state).toBe("offline");
  expect(seen.get("survival")).toMatchObject({ state: "online", requests: [{ id: "r1" }, { id: "r2" }, { id: "r3" }] });
  dev.setAnswers({ slow: true });
  const late = [api.start("creative"), api.signOut()].map((work) => work.catch((error: Error) => error.message));
  dev.reset();
  await vi.advanceTimersByTimeAsync(2500);
  for (const answer of await Promise.all(late)) expect(answer).toContain("Another session");
  expect(server("creative").state).toBe("offline");
  expect(dev.session().status).toBe("signedIn");
  dev.setAnswers({ slow: false, fail: true });
  await expect(api.start("creative")).rejects.toThrow();
});

function join(name: string) {
  const { api } = setup();
  as(name);
  const events: ServerEvent[] = [];
  api.connect((e) => events.push(e));
  const last = (id: string) => events.findLast((e) => e.type === "server" && e.server.id === id) as { server: Server } | undefined;
  return { api, events, get: (id: string) => last(id)?.server };
}

test("a helper only answers requests, and gets nothing else", async () => {
  const { api, events, get } = join("jonas");
  expect(get("survival")).toMatchObject({ whitelist: [], banned: [], discordNames: [], backups: [] });
  expect(get("survival")!.online).toHaveLength(5);
  await api.answerRequest("survival", "r1", true);
  expect(get("survival")!.requests.map((r) => r.id)).toEqual(["r2", "r3"]);
  // Where it came from is theirs to know.
  expect(get("survival")!.requests[1]).toMatchObject({ name: "Moosbart", discord: null });
  const refused = [
    api.allow("survival", "Haselmaus"),
    api.kick("survival", "Mossfox", ""),
    api.start("survival"),
    api.command("survival", "list"),
    api.createBackup("survival"),
    api.setupInfo(),
    api.accounts(),
  ];
  for (const { status } of await Promise.allSettled(refused)) expect(status).toBe("rejected");

  await expect(api.answerRequest("creative", "r1", true)).rejects.toThrow("No server called creative");
  as("admin");
  void api.start("creative");
  await api.command("survival", "list");
  await vi.advanceTimersByTimeAsync(5000);
  expect(events.filter((e) => e.type === "log")).toEqual([]);
  expect(get("creative")).toBeUndefined();
  expect(get("survival")).toMatchObject({ whitelist: [], backups: [] });
});

test("a moderator handles players, not the server", async () => {
  const { api, get } = join("mira");
  await api.kick("survival", "Mossfox", "");
  expect(get("survival")!.online.map((p) => p.name)).not.toContain("Mossfox");
  await api.allow("survival", "Haselmaus");
  expect(get("survival")!.whitelist[0]).toBe("Haselmaus");
  expect(get("survival")!.backups).toEqual([]);
  expect(get("modded")).toBeUndefined();
  await expect(api.stop("survival")).rejects.toThrow("Not allowed");
  await expect(api.accounts()).rejects.toThrow("Not allowed");
});

test("accounts: names are unique, your own stays, a removed one is out at once", async () => {
  const { api, events } = join("jonas");
  as("admin");
  const settle = async (work: Promise<unknown>) => (await Promise.all([work.catch((error: Error) => error.message), vi.advanceTimersByTimeAsync(500)]))[0];
  const access = { admin: false, servers: { modded: "helper", constructor: "helper" } } as const;
  await settle(own(api).confirmPassword("long enough"));
  expect(await settle(api.addAccount({ ...access, name: "MIRA", password: "long enough" }))).toBe("taken");
  expect(await settle(api.addAccount({ ...access, name: "nils", password: "short" }))).toBe("invalid");
  expect(await settle(api.addAccount({ ...access, name: "nils", password: "long enough" }))).toBeUndefined();
  const [admin, , jonas, , , , , nils] = await api.accounts();
  expect(nils).toMatchObject({ name: "nils", admin: false, servers: { modded: "helper" } });
  expect(Object.keys(nils.servers)).toEqual(["modded"]);
  expect(await settle(api.changeAccount(admin.id, access))).toContain("own");
  expect(await settle(api.removeAccount(admin.id))).toContain("own");

  await settle(api.removeAccount(jonas.id));
  expect(events.slice(-2)).toEqual([{ type: "removed", serverId: "survival" }, { type: "ended" }]);
  const seen = events.length;
  await api.kick("survival", "Mossfox", "");
  expect(events).toHaveLength(seen);
  expect(await settle(api.signIn("Jonas", "long enough"))).toBeNull();
  expect(await settle(api.signIn("NILS", "long enough"))).toMatchObject({ account: { id: nils.id } });
  as("jonas");
  expect(await api.session()).toEqual({ status: "signedOut" });
});

test("a sign-up link works once and for five minutes", async () => {
  const { api, get } = setup();
  const settle = async <T,>(work: Promise<T>) => (await vi.advanceTimersByTimeAsync(1000), work);
  expect(await settle(api.invite("nope"))).toEqual({ status: "expired" });
  expect(await settle(api.invite("demo"))).toMatchObject({ status: "open", server: "Survival", discord: "wanda.w" });
  expect(await settle(api.requestJoin("demo", "mossfox", ""))).toBe("listed");
  expect(await settle(api.requestJoin("demo", "Wandervogel", "Hi"))).toBe("sent");
  expect(get("survival").requests[0]).toMatchObject({ name: "Wandervogel", discord: "wanda.w", note: "Hi" });
  expect(await settle(api.requestJoin("demo", "Wandervogel", ""))).toBe("used");

  const late = setup().api;
  await settle(late.invite("demo"));
  await vi.advanceTimersByTimeAsync(5 * 60_000);
  expect(await settle(late.requestJoin("demo", "Wandervogel", ""))).toBe("expired");
});

test("a name nobody has in Minecraft and a silent Mojang are told apart, and both leave the link open", async () => {
  const { api, get } = setup();
  const settle = async <T,>(work: Promise<T>) => (await vi.advanceTimersByTimeAsync(1000), work);
  await expect(settle(Promise.allSettled([api.requestJoin("demo", "Nobody", "")]))).resolves.toMatchObject([{ reason: { code: "noSuchPlayer" } }]);
  expect(await settle(api.requestJoin("demo", "MojangDown", ""))).toBe("later");
  expect(get("survival").requests.map((r) => r.name)).not.toContain("MojangDown");
  expect(await settle(api.requestJoin("demo", "Wandervogel", ""))).toBe("sent");
});

test("while a ban lasts neither the name nor the Discord person behind it can ask, and the link stays good", async () => {
  const { api, hands } = createSample();
  const settle = async <T,>(work: Promise<T>) => (await vi.advanceTimersByTimeAsync(600), work);
  const survival = () => hands.servers()[0];
  const ask = (name: string) => settle(api.requestJoin("demo", name, ""));
  expect(await ask("XX_Griefer_xx")).toBe("refused");
  // Still on the whitelist, but the ban wins.
  await api.ban("survival", "Mossfox", "", 3_600_000);
  expect(await ask("mossfox")).toBe("refused");
  hands.invites.set("theirs", { server: "survival", discord: "mossfox", until: 0, used: false });
  expect(await settle(api.requestJoin("theirs", "Wandervogel", ""))).toBe("refused");
  expect(survival().requests.map((r) => r.id)).toEqual(["r1", "r2", "r3"]);
  await vi.advanceTimersByTimeAsync(3_600_000);
  hands.invites.set("later", { server: "survival", discord: "mossfox", until: 0, used: false });
  expect(await settle(api.requestJoin("later", "Wandervogel", ""))).toBe("sent");
  hands.invites.set("free", { server: "survival", discord: "wanda.w", until: 0, used: false });
  expect(await settle(api.requestJoin("free", "xX_griefer_Xx", ""))).toBe("refused");
  await api.unban("survival", "xX_griefer_Xx");
  expect(await settle(api.requestJoin("free", "xX_griefer_Xx", ""))).toBe("sent");
});

test("a ban closes the open requests of the name and of the Discord person behind it, and no others", async () => {
  const { api, hands } = createSample();
  const ids = () => hands.servers()[0].requests.map((r) => r.id);
  await api.ban("survival", "haselmaus", "", 3_600_000);
  expect(ids()).toEqual(["r2", "r3"]);
  // Under another name, by the person who joined as Nachtfalter.
  hands.change("survival", { requests: [{ id: "other", name: "Nachteule", discord: "falter_n", at: Date.now() }, ...hands.servers()[0].requests] });
  await api.ban("survival", "Nachtfalter", "");
  expect(ids()).toEqual(["r2", "r3"]);
  await api.ban("survival", "moosbart", "");
  expect(ids()).toEqual(["r2"]);
});

test("requests of the same moment have ids of their own, and one from a link stays beside one from Discord", async () => {
  const { api, hands } = createSample();
  for (const [token, discord] of [["one", "wanda.w"], ["two", "ben.b"]]) hands.invites.set(token, { server: "survival", discord, until: 0, used: false });
  const both = Promise.all([api.requestJoin("one", "Moosbart", ""), api.requestJoin("two", "Moosbart", "")]);
  await vi.advanceTimersByTimeAsync(600);
  expect(await both).toEqual(["sent", "sent"]);
  const asks = hands.servers()[0].requests.filter((r) => r.name === "Moosbart");
  expect(new Set(asks.map((r) => r.id)).size).toBe(3);
  await api.answerRequest("survival", asks[0].id, false);
  expect(hands.servers()[0].requests.filter((r) => r.name === "Moosbart")).toEqual(asks.slice(1));
  await api.answerRequest("survival", "r3", true);
  expect(hands.servers()[0].requests.map((r) => r.id)).toEqual(["r1", "r2"]);
  // From the link: nobody knows a Discord name, so none is kept.
  expect((await api.player("survival", "Moosbart"))!.discord).toBeNull();
  await expect(api.answerRequest("survival", asks[1].id, true)).rejects.toMatchObject({ code: "gone" });
});

test("a name put on the whitelist by hand has no open request left", async () => {
  const { api, hands } = createSample();
  await api.allow("survival", "moosbart");
  expect(hands.servers()[0].requests.map((r) => r.id)).toEqual(["r1", "r2"]);
});

test("settings: admins only, and every field is checked again", async () => {
  const { api, get } = setup();
  const save = async (id: string, general: object) => {
    const work = api.saveSettings(id, { general }).then(() => "saved", (error: Error) => error.message);
    await vi.advanceTimersByTimeAsync(500);
    return work;
  };
  expect((await api.settings("creative")).general).toEqual({ name: "Creative", accent: "#8b5ef4", address: "creative.example.org", type: "Fabric", version: "26.4.1", memory: 3, cpu: null, restartAfterCrash: true });
  const wrong: object[] = [
    { name: "  " }, { name: "SURVIVAL" }, { name: "x".repeat(33) }, { name: 5 },
    { address: "" }, { address: "https://a.example.org" }, { address: "a b" }, { address: "a.example.org:0" }, { address: "a.example.org:70000" },
    { type: "Paper" }, { type: "Bukkit" }, { type: "constructor" }, { type: ["Fabric"] }, { version: "1.0" }, { version: "26.4.1 " }, { version: "1.21.11" }, { version: ["26.4.1"] }, { type: "Forge", version: "1.12.2" }, { memory: 0 }, { memory: 17 }, { memory: 2.5 }, { memory: "4" }, { cpu: 0 }, { cpu: 9 },
    { restartAfterCrash: "yes" }, { image: "x" }, { constructor: "x" },
  ];
  for (const fields of wrong) expect([fields, await save("creative", { address: "new.example.org", ...fields })]).not.toContain("saved");
  expect(get("creative")).toMatchObject({ name: "Creative", accent: "#8b5ef4", address: "creative.example.org" });
  for (const address of ["203.0.113.5:25570", "[2001:db8::1]:25565", "münchen.example.org"]) expect([address, await save("creative", { address })]).toEqual([address, "saved"]);
  expect(await save("creative", { name: " creative ", cpu: 8 })).toBe("saved");
  expect((await api.settings("creative")).general).toMatchObject({ name: "creative", cpu: 8 });

  for (const name of ["mira", "jonas"]) {
    as(name);
    await expect(api.settings("survival")).rejects.toThrow("Not allowed");
    expect(await save("survival", { name: "Mine" })).toBe("Not allowed");
    await expect(api.settings("modded")).rejects.toThrow("No server called modded");
  }
});

test("a right that is lost while saving counts", async () => {
  const { api, get } = setup();
  const work = api.saveSettings("survival", { general: { name: "Mine" } }).catch((error: Error) => error.message);
  as("jonas");
  await vi.advanceTimersByTimeAsync(500);
  expect(await work).toBe("Not allowed");
  expect(get("survival").name).toBe("Survival");
});

test("only type, version, memory and cpu of a running server wait for a restart", async () => {
  const { api, hands } = createSample();
  const get = (id: string) => hands.servers().find((s) => s.id === id)!;
  const before = { type: "Fabric", version: "1.21.11" } as const;
  hands.change("survival", before);
  hands.change("creative", { ...before, world: before });
  const save = async (id: string, general: SettingsChanges["general"]) => {
    const work = api.saveSettings(id, { general });
    await vi.advanceTimersByTimeAsync(500);
    return (await work).general;
  };
  await save("survival", { name: "Main", address: "main.example.org", restartAfterCrash: false, memory: 6 });
  expect(get("survival")).toMatchObject({ name: "Main", restartNeeded: false });
  for (const change of [{ type: "Forge" }, { version: "26.3" }, { memory: 8 }, { cpu: null }] as const) {
    expect(await save("survival", change)).toMatchObject(change);
    expect(get("survival")).toMatchObject({ restartNeeded: true, ...before, memory: { limit: 6, saved: "memory" in change ? 8 : 6 } });
    const restarted = api.restart("survival");
    await vi.advanceTimersByTimeAsync(10_000);
    await restarted;
    expect(get("survival").restartNeeded).toBe(false);
    expect((await api.settings("survival")).general).toMatchObject(change);
    const { type, version } = get("survival");
    if (!("memory" in change || "cpu" in change)) expect({ type, version }).toMatchObject(change);
    await vi.advanceTimersByTimeAsync(0);
    // A world that ran on something newer cannot go back by itself.
    hands.change("survival", before);
    await save("survival", { memory: 6, cpu: 4 });
    const back = api.restart("survival");
    await vi.advanceTimersByTimeAsync(10_000);
    await back;
  }
  await save("creative", { version: "26.3", memory: 5 });
  expect(get("creative")).toMatchObject({ restartNeeded: false, version: "26.3", memory: { limit: 5, saved: 5 } });
});

test("type and version are checked together, and what the server runs stays allowed", async () => {
  const { api, hands } = createSample();
  const get = (id: string) => hands.servers().find((s) => s.id === id)!;
  const world = { type: "NeoForge", version: "26.4.1" } as const;
  hands.change("creative", { version: "1.21.8", world: { type: "Fabric", version: "1.21.8" } });
  hands.change("modded", { ...world, world });
  const save = saver(api);
  // Paper has no 26.4.1, whichever of the two comes first.
  expect(await save("creative", { general: { type: "Paper", version: "26.4.1" } })).toContain("version");
  expect(await save("creative", { general: { version: "1.21.4" } })).toContain("version");
  expect(await save("creative", { general: { type: "Paper" } })).toBe("saved");
  expect(await save("creative", { general: { version: "26.4.1" } })).toContain("version");
  expect(get("creative")).toMatchObject({ type: "Paper", version: "1.21.8" });
  // One that is in no list keeps running, and its other settings can be saved.
  expect(await save("modded", { general: { type: "NeoForge", version: "26.4.1", memory: 5 } })).toBe("saved");
  expect(await save("modded", { general: { type: "Forge" } })).toContain("version");
  expect(await save("modded", { general: { type: "Vanilla" } })).toBe("saved");
});

test("what counts for older is what the world ran on, not what was saved since", async () => {
  const { api, hands } = createSample();
  const get = () => hands.servers().find((s) => s.id === "creative")!;
  const save = saver(api);
  const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);
  const old = { type: "Fabric", version: "1.21.11" } as const;
  hands.change("creative", { ...old, world: old, backups: get().backups.map((one) => ({ ...one, ran: old })) });
  // Never started on it, so it can be taken back.
  expect([await save("creative", { general: { version: "26.4.1" } }), await save("creative", { general: { version: "1.21.11" } })]).toEqual(["saved", "saved"]);
  await save("creative", { general: { version: "26.4.1" } });
  void api.start("creative");
  await wait(8000);
  void api.stop("creative");
  await wait(8000);
  expect(get()).toMatchObject({ state: "offline", world: { type: "Fabric", version: "26.4.1" } });
  expect(await save("creative", { general: { version: "1.21.11" } })).toContain("version");
  // The world of a backup is as old as the backup.
  void api.restoreBackup("creative", get().backups[1].id);
  await wait(8000);
  expect(get()).toMatchObject({ version: "26.4.1", world: old, restored: { worked: true } });
  expect(await save("creative", { general: { version: "1.21.11" } })).toBe("saved");
});

test("a backup tells what its world ran on, and no way of restoring one starts an older version on a newer world", async () => {
  const { api, hands } = createSample();
  const get = () => hands.servers().find((s) => s.id === "creative")!;
  const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);
  const to = (version: string) => saver(api)("creative", { general: { version } });
  const start = async () => {
    const ended = api.start("creative").then(() => "started", (error: Error) => error);
    await wait(8000);
    return ended;
  };
  const stop = async () => {
    void api.stop("creative");
    await wait(8000);
  };
  const [old, now] = ["1.21.11", "26.4.1"].map((version) => ({ type: "Fabric", version }) as const);
  hands.change("creative", { ...old, world: old });
  // Saved, but it never ran on it.
  await to(now.version);
  void api.createBackup("creative");
  await wait(8000);
  expect(get().backups[0].ran).toEqual(old);
  expect(await start()).toBe("started");
  await stop();
  void api.createBackup("creative");
  await wait(8000);
  const [newest, first] = get().backups;
  expect([newest.ran, first.ran]).toEqual([now, old]);

  // What gets saved while one is put back is for its world, and then it fails.
  hands.change("creative", { backups: [first, newest] });
  hands.failRestore("creative");
  expect(await to(old.version)).toBe("saved");
  await wait(8000);
  expect(get()).toMatchObject({ ...old, world: now, restored: { worked: false } });
  expect(await start()).toBeInstanceOf(TooOldError);
  expect(get()).toMatchObject({ state: "offline", world: now });
  expect((await api.activity({})).entries[0].kind).not.toBe("started");

  // One of an older world fits.
  void api.restoreBackup("creative", first.id);
  await wait(8000);
  expect(await start()).toBe("started");
  await stop();
  // One of a newer world does not, until a newer version is saved.
  void api.restoreBackup("creative", newest.id);
  await wait(8000);
  expect([await start(), await to(now.version), await start()]).toEqual([expect.any(TooOldError), "saved", "started"]);
  await stop();

  hands.change("creative", { backups: [{ ...first, ran: null }] });
  void api.restoreBackup("creative", first.id);
  await wait(8000);
  expect(get().world).toBe("unknown");
  void api.createBackup("creative");
  await wait(8000);
  expect(get().backups[0].ran).toBeNull();
});

test("only a version that has a map gets one", async () => {
  const { api, hands } = createSample();
  const map = async (type: Server["type"], version: string) => {
    hands.change("creative", { type, version, world: null, state: "offline", map: null });
    void api.start("creative");
    await vi.advanceTimersByTimeAsync(8000);
    const { state, map } = hands.servers().find((s) => s.id === "creative")!;
    return [state, map !== null];
  };
  expect([await map("Forge", "1.20.1"), await map("Forge", "1.12.2"), await map("Quilt", "26.3"), await map("Vanilla", "26.3")]).toEqual([["online", true], ["online", false], ["online", false], ["online", false]]);
});

test("a change that is taken back needs no restart", async () => {
  const { api, hands } = createSample();
  const get = (id: string) => hands.servers().find((s) => s.id === id)!;
  hands.change("survival", { version: "26.3" });
  const save = async (general: SettingsChanges["general"]) => {
    const work = api.saveSettings("survival", { general });
    await vi.advanceTimersByTimeAsync(500);
    return (await work).general;
  };
  await save({ version: "26.4.1", cpu: null });
  await save({ version: "26.3" });
  expect(get("survival").restartNeeded).toBe(true);
  expect(await save({ cpu: 4 })).toMatchObject({ version: "26.3", cpu: 4 });
  expect(get("survival").restartNeeded).toBe(false);
});

test("a new server's name is checked again when it is added", async () => {
  const { api, get } = setup();
  const add = (name: string) => api.addServer({ name, type: "Fabric", version: "26.4.1", memory: 2 }).then(() => "added", () => "refused");
  const works = [add("Second"), add("second"), add(" "), add("Survival")];
  await vi.advanceTimersByTimeAsync(700);
  expect(await Promise.all(works)).toEqual(["added", "refused", "refused", "refused"]);
  expect(get("second").name).toBe("Second");
});

test("a change of the settings is told to admins only", async () => {
  const mods = join("mira");
  as("admin");
  const admins: ServerEvent[] = [];
  mods.api.connect((e) => admins.push(e));
  await mods.api.setRestartAfterCrash("survival", false);
  expect(admins).toContainEqual({ type: "settings", serverId: "survival" });
  expect(mods.events.filter((e) => e.type === "settings")).toEqual([]);
});

test("what waits for a restart outlives a crash", async () => {
  const { api, hands } = createSample();
  const server = () => hands.servers().find((s) => s.id === "survival")!;
  hands.change("survival", { version: "1.21.11" });
  const saved = api.saveSettings("survival", { general: { version: "26.3" } });
  await vi.advanceTimersByTimeAsync(500);
  await saved;
  hands.change("survival", { state: "crashed" });
  const started = api.start("survival");
  await vi.advanceTimersByTimeAsync(5000);
  await started;
  expect(server()).toMatchObject({ state: "online", version: "26.3", restartNeeded: false });
});

/** Saves and waits until it is through. */
const saver = (api: ReturnType<typeof setup>["api"]) => async (id: string, changes: object) => {
  const work = api.saveSettings(id, changes).then(() => "saved", (error: Error) => error.message);
  await vi.advanceTimersByTimeAsync(500);
  return work;
};

test("Minecraft settings: admins only, checked again, and only what is sent changes", async () => {
  const { api, get } = setup();
  const save = saver(api);
  const before = await api.settings("creative");
  for (const game of [{ viewDistance: 33 }, { messageTop: "a\nb" }, { messageBottom: "a\u0007" }, { seed: "1" }, { hardcore: true }, { onlineMode: false }]) expect(await save("creative", { general: { memory: 4 }, game: { pvp: true, ...game } })).toContain("is not valid");
  expect(await save("creative", { general: { memory: 99 }, game: { pvp: true } })).toContain("is not valid");
  expect(await api.settings("creative")).toEqual(before);

  // A stopped server takes them at once, and the dashboard has the same player limit.
  expect(await save("creative", { game: { maxPlayers: 30 } })).toBe("saved");
  expect(await save("creative", { game: { pvp: true } })).toBe("saved");
  expect(get("creative")).toMatchObject({ maxPlayers: 30, restartNeeded: false });
  expect(await api.settings("creative")).toEqual({ ...before, game: { ...before.game, maxPlayers: 30, pvp: true } });

  for (const name of ["mira", "jonas"]) {
    as(name);
    expect(await save("survival", { game: { pvp: false } })).toBe("Not allowed");
  }
});

test("the server icon: checked again, waits for the restart, can go, is never in the log, and the server always has the saved one", async () => {
  const { api, get } = setup();
  const save = saver(api);
  const iconOf = async (id: string) => {
    const { icon } = (await api.settings(id)).game;
    expect(get(id).icon).toBe(icon);
    return icon;
  };
  expect(isServerIcon(await iconOf("survival"))).toBe(true);
  expect(await iconOf("creative")).toBeNull();
  void api.addServer({ name: "Fresh", type: "Fabric", version: "26.4.1", memory: 2 });
  await vi.advanceTimersByTimeAsync(10_000);
  expect(await iconOf("fresh")).toBeNull();
  // Its name again after it was removed: another server, without the old picture.
  await save("fresh", { game: { icon: testIcon() } });
  expect(await iconOf("fresh")).toBe(testIcon());
  await api.removeServer("fresh");
  void api.addServer({ name: "Fresh", type: "Fabric", version: "26.4.1", memory: 2 });
  await vi.advanceTimersByTimeAsync(10_000);
  expect(get("fresh")).toBeUndefined();
  expect(await iconOf("fresh-2")).toBeNull();
  const first = await iconOf("survival");
  const { head, data, end } = pngParts();
  const wide = pngParts(65);
  const png = (...parts: number[][]) => address([...MAGIC, ...parts.flat()]);
  const wrong = [address([0xff, 0xd8, 0xff, 0xe0], "image/jpeg"), png(wide.head, wide.data, end), png(head, part("tEXt", [65, 0, 66]), data, end), png(head, part("eXIf", [77, 77]), data, end), png(head, part("IDAT", Array<number>(25_000).fill(1)), end), png(head, data, end, [1]), "rubbish", "", 5, undefined];
  for (const icon of wrong) expect(await save("survival", { game: { pvp: false, icon } })).toBe("icon is not valid");
  expect((await api.settings("survival")).game).toMatchObject({ icon: first, pvp: true });

  expect(await save("survival", { game: { icon: testIcon() } })).toBe("saved");
  expect(get("survival").restartNeeded).toBe(true);
  expect(await iconOf("survival")).toBe(testIcon());
  await save("survival", { game: { icon: null } });
  expect(await iconOf("survival")).toBeNull();
  await save("survival", { game: { icon: first } });
  expect(get("survival").restartNeeded).toBe(false);
  await save("survival", { game: { icon: testIcon() } });
  const restarted = api.restart("survival");
  await vi.advanceTimersByTimeAsync(10_000);
  await restarted;
  expect(get("survival").restartNeeded).toBe(false);
  expect(await iconOf("survival")).toBe(testIcon());

  await save("creative", { game: { icon: testIcon([1, 2, 3]) } });
  expect(get("creative").restartNeeded).toBe(false);
  expect(await iconOf("creative")).toBe(testIcon([1, 2, 3]));
  const log = JSON.stringify(await api.activity({}));
  expect(log).toContain("settingsSaved");
  expect(log).not.toContain("base64");
  for (const name of ["mira", "jonas"]) {
    as(name);
    expect(await save("survival", { game: { icon: null } })).toBe("Not allowed");
  }
});

test("world rules work at once, also on a running server, and are checked", async () => {
  const { api, get } = setup();
  const save = saver(api);
  const { rules } = await api.settings("survival");
  // All of them or none, and a rule is no setting.
  for (const wrong of [{ sleepPercent: 101 }, { pvp: true }]) expect(await save("survival", { rules: { keepInventory: true, ...wrong } })).toContain("is not valid");
  expect(await save("survival", { game: { keepInventory: true } })).toContain("is not valid");
  expect((await api.settings("survival")).rules).toEqual(rules);
  expect(await save("survival", { rules: { keepInventory: true } })).toBe("saved");
  expect(get("survival").restartNeeded).toBe(false);

  // A restart that takes waiting settings leaves them alone.
  await save("survival", { game: { pvp: false } });
  const restarted = api.restart("survival");
  await vi.advanceTimersByTimeAsync(10_000);
  await restarted;
  expect((await api.settings("survival")).rules).toEqual({ ...rules, keepInventory: true });
  as("mira");
  expect(await save("survival", { rules: { keepInventory: false } })).toBe("Not allowed");
});

test("Minecraft settings of a running server wait for a restart, and taking them back does not", async () => {
  const { api, get } = setup();
  const save = saver(api);
  await save("survival", { game: { maxPlayers: 40, whitelist: false } });
  expect(get("survival")).toMatchObject({ maxPlayers: 20, restartNeeded: true });
  expect((await api.settings("survival")).game).toMatchObject({ maxPlayers: 40, whitelist: false });
  await save("survival", { game: { maxPlayers: 20 } });
  expect(get("survival").restartNeeded).toBe(true);
  await save("survival", { game: { whitelist: true } });
  expect(get("survival").restartNeeded).toBe(false);

  await save("survival", { general: { memory: 8 }, game: { maxPlayers: 40, whitelist: false } });
  const restarted = api.restart("survival");
  await vi.advanceTimersByTimeAsync(10_000);
  await restarted;
  expect(get("survival")).toMatchObject({ maxPlayers: 40, restartNeeded: false, memory: { limit: 8 } });
  expect((await api.settings("survival")).game).toMatchObject({ maxPlayers: 40, whitelist: false, difficulty: "normal" });
});

test("PvP, monsters, Nether and command blocks work at once where they are world rules, and wait for a restart on older versions", async () => {
  const { api, get } = setup();
  const save = saver(api);
  const four = { pvp: false, monsters: false, nether: false, commandBlocks: true };
  await save("survival", { game: four });
  expect(get("survival").restartNeeded).toBe(false);
  await save("survival", { game: { pvp: true, viewDistance: 12 } });
  expect(get("survival").restartNeeded).toBe(true);
  await save("survival", { game: { viewDistance: 10 } });
  expect((await api.settings("survival")).game).toMatchObject({ ...four, pvp: true });

  const started = api.start("modded");
  await vi.advanceTimersByTimeAsync(10_000);
  await started;
  expect(get("modded")).toMatchObject({ state: "online", version: "1.20.1", restartNeeded: false });
  await save("modded", { game: { pvp: false } });
  expect(get("modded").restartNeeded).toBe(true);
  // The version that runs counts, not the one that waits.
  await save("modded", { general: { version: "26.4.1" }, game: { pvp: true, monsters: false } });
  expect(get("modded")).toMatchObject({ version: "1.20.1", restartNeeded: true });
  await save("modded", { general: { version: "1.20.1" } });
  expect(get("modded").restartNeeded).toBe(true);
  await save("modded", { game: { monsters: true } });
  expect(get("modded").restartNeeded).toBe(false);
});

test("a new backup pushes out the oldest ones over the limit, saving alone and a failed one delete nothing", async () => {
  const { api, get } = setup();
  expect((await api.settings("survival")).backups).toEqual({ keep: 10 });
  const before = get("survival").backups.map((b) => b.id);
  const save = api.saveSettings("survival", { backups: { keep: 3 } });
  await vi.advanceTimersByTimeAsync(500);
  await save;
  expect(get("survival").backups).toHaveLength(7);
  // The disk is full.
  vi.spyOn(Date.prototype, "toISOString").mockImplementationOnce(() => {
    throw new Error("no space");
  });
  const failed = expect(api.createBackup("survival")).rejects.toThrow("no space");
  await vi.advanceTimersByTimeAsync(10_000);
  await failed;
  expect(get("survival").backups.map((b) => b.id)).toEqual(before);
  const done = api.createBackup("survival");
  await vi.advanceTimersByTimeAsync(10_000);
  await done;
  expect(get("survival").backups.slice(1).map((b) => b.id)).toEqual(before.slice(0, 2));
});

test("fewer backups, then more again: the next one costs one old backup at most", async () => {
  const { api, get } = setup();
  const old = get("survival").backups.map((b) => b.id);
  for (const keep of [old.length - 2, old.length - 1]) {
    const saved = api.saveSettings("survival", { backups: { keep } });
    await vi.advanceTimersByTimeAsync(1000);
    await saved;
  }
  const done = api.createBackup("survival");
  await vi.advanceTimersByTimeAsync(10_000);
  await done;
  expect(get("survival").backups.map((b) => b.id).slice(1)).toEqual(old.slice(0, -1));
});

test("without the password nobody gets rid of the old backups by making new ones", async () => {
  const { api, get } = setup();
  const old = get("survival").backups.map((b) => b.id);
  for (let i = 0; i < 12; i++) {
    const done = api.createBackup("survival");
    await vi.advanceTimersByTimeAsync(10_000);
    await done;
  }
  const ids = get("survival").backups.map((b) => b.id);
  expect(ids).toHaveLength(10);
  expect(ids.slice(3)).toEqual(old);
});

test("the number of kept backups is checked, all or nothing, and needs an admin", async () => {
  const { api } = setup();
  for (const keep of [0, 101, 2.5, NaN, "5"]) {
    const refused = expect(api.saveSettings("creative", { general: { name: "Other" }, backups: { keep: keep as number } })).rejects.toThrow("keep is not valid");
    await vi.advanceTimersByTimeAsync(500);
    await refused;
  }
  const now = await api.settings("creative");
  expect([now.general.name, now.backups.keep]).toEqual(["Creative", 10]);
  as("mira");
  const denied = expect(api.saveSettings("creative", { backups: { keep: 5 } })).rejects.toThrow("Not allowed");
  await vi.advanceTimersByTimeAsync(500);
  await denied;
});
