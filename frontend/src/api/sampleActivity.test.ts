import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { commandText } from "../../../shared/activityText";
import type { Activity, ActivityFilter } from "./activity";
import { createSample } from "./sample";
import { SAMPLE_SETUP_CODE } from "./sampleSetup";
import { own, typed } from "./testOwn";
import type { Api, ServerEvent } from "./types";

const DAY = 86_400_000;
const as = (name: string) => localStorage.setItem("specula-sample-session", name);
const justSignedIn = (name = "admin") => as(JSON.stringify({ name, admin: true, typedAt: Date.now() }));

beforeEach(() => {
  vi.useFakeTimers();
  // Keeps players from coming and going on their own.
  vi.spyOn(Math, "random").mockReturnValue(0.99);
  justSignedIn();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function setup() {
  const { api, hands } = createSample();
  const settle = async <T>(work: Promise<T>, ms = 1000) => (await Promise.all([work.catch((error: Error) => error), vi.advanceTimersByTimeAsync(ms)]))[0];
  const all = async (filter: ActivityFilter = {}) => {
    const entries: Activity[] = [];
    for (let more = true; more; ) {
      const page = await api.activity(filter, entries.at(-1)?.id);
      entries.push(...page.entries);
      more = page.more;
    }
    return entries;
  };
  /** What came on top since, oldest first. */
  const since = async (work: () => Promise<unknown>) => {
    const [top] = await all();
    await work();
    const now = await all();
    return now.slice(0, now.findIndex((e) => e.id === top.id)).reverse();
  };
  return { api, hands, settle, all, since };
}

test("no action leaves a password, token, code or link in the log", async () => {
  const { api, hands, settle, all } = setup();
  const S = "S3CRET";
  const link = `https://example.org/join/${S}`;
  const backups = () => hands.servers()[0].backups;
  const addresses: string[] = [];
  const actions: { [Key in keyof Api]: (() => unknown) | null } = {
    // They change nothing.
    session: null, setupAccess: null, setupInfo: null, accounts: null, activity: null, face: null, connect: null, sessions: null, announce: null, settings: null, player: null, playHours: null, joinAnswer: null, status: null, map: null, reportPage: null, discord: null,
    // At the end, a new install starts over.
    finishSetup: null, sendSetupCode: null,
    // Players do these, not accounts.
    invite: () => api.invite(S), requestJoin: () => api.requestJoin("demo", "Wanda", `${S} ${link}`),
    report: async () => {
      hands.setPages("survival", { report: { public: true } });
      expect(await api.report("survival", { by: S, player: "TinkerTom", text: `${S} ${link}` })).toBe("sent");
    },
    closeReport: () => api.closeReport("survival", "p1"),
    makeLink: async () => {
      const { address } = await api.makeLink("survival", { name: S, lasts: 3_600_000, uses: 2, direct: true, note: "off" });
      addresses.push(address.split("/").at(-1)!);
      const joined = await api.requestJoin(addresses[0], "Wanderfalke", `${S} ${link}`);
      addresses.push((joined as { answer: string }).answer);
    },
    endLink: () => api.endLink("survival", hands.servers()[0].links![0].id),
    confirmPassword: async () => {
      await own(api).confirmPassword("wrong");
      return own(api).confirmPassword(S);
    },
    endSession: async () => api.endSession((await api.sessions())[1].id),
    endOtherSessions: () => api.endOtherSessions(),
    setMinecraftName: async () => {
      await api.setMinecraftName("Birkenrinde");
      await api.setMinecraftName(null);
    },
    changePassword: () => own(api).changePassword(S, `${S} long enough`),
    addAccount: () => api.addAccount({ name: "nils", password: `${S} long enough`, admin: false, servers: {} }),
    changeAccount: () => api.changeAccount("a3", { password: `${S} long enough`, admin: false, servers: {} }),
    removeAccount: () => api.removeAccount("a3"),
    handOver: () => { justSignedIn("owner"); return api.handOver("a4", typed(`${S} long enough`)).finally(() => justSignedIn()); },
    // a4 is the main owner now, and a1 another one.
    takeOwner: () => api.takeOwner("a1", typed(`${S} long enough`)),
    giveOwner: () => api.giveOwner("a1", typed(`${S} long enough`)),
    giveUpOwner: () => { justSignedIn("owner"); return own(api).giveUpOwner(`${S} long enough`).finally(() => justSignedIn()); },
    addServer: () => api.addServer({ name: "New", type: "Fabric", version: "26.4.1", memory: 2 }),
    removeServer: () => api.removeServer("new"),
    start: () => api.start("creative"),
    stop: () => api.stop("creative"),
    restart: () => api.restart("creative"),
    plan: () => api.plan("survival", "restart", 600, `${S} ${link}`),
    cancelPlan: () => api.cancelPlan("survival"),
    setRestartAfterCrash: () => api.setRestartAfterCrash("survival", false),
    maintenance: null,
    startMaintenance: () => api.startMaintenance("survival", { players: ["Kupferkessel"], message: `${S} ${link}` }, true),
    forgetPlayer: () => api.forgetPlayer("oxid4te"),
    endMaintenance: () => api.endMaintenance("survival"),
    saveSettings: () => api.saveSettings("survival", { game: { messageTop: S, resourcePack: link }, status: { discord: `https://discord.gg/${S}` }, announce: { start: S } }),
    command: async () => {
      for (const text of [`login ${S}`, `/register ${S} ${S}`, `msg Mossfox ${S}`, `minecraft:tell Mossfox ${S}`, `execute as Mossfox run login ${S}`, `EXECUTE run ExEcUtE run auth ${S}`, `say ${link}`, `say example.org/join/${S}`, `say example.org:8443/join/${S}`, `say example.org?code=${S}`, `login\u00a0${S}`]) await api.command("survival", text);
    },
    saveCommand: async () => {
      await api.saveCommand("survival", { name: "Sign in", command: `login ${S}` });
      await api.saveCommand("survival", { id: "c4", name: `at x.org/${S}`.slice(0, 24), command: `say ${S}` });
    },
    removeCommand: () => api.removeCommand("survival", "c4"),
    kick: () => api.kick("survival", "Mossfox", `see ${link}`),
    // The second one runs out by itself.
    ban: async () => {
      await api.ban("survival", "TinkerTom", `see ${link}`);
      await api.ban("survival", "Nachtfalter", "", 3_600_000);
      await vi.advanceTimersByTimeAsync(3_700_000);
      justSignedIn();
    },
    unban: () => api.unban("survival", "TinkerTom"),
    allow: () => api.allow("survival", "TinkerTom"),
    disallow: () => api.disallow("survival", "TinkerTom"),
    deop: () => api.deop("survival", "Mossfox"),
    calls: null,
    saveCalls: () => api.saveCalls({ skins: false }),
    setDiscordToken: () => api.setDiscordToken(`${S}.${S}.${S}`),
    removeDiscordToken: async () => {
      await api.removeDiscordToken();
      await api.setDiscordToken(`${S}.${S}.${S}`);
    },
    uploadMod: () => api.uploadMod("modded", new File([S], "new-lamps.jar"), { replace: false, onProgress: () => {}, signal: new AbortController().signal }),
    switchMod: () => api.switchMod("modded", "cave-lights-1.1.jar", true),
    removeMod: () => api.removeMod("modded", "cave-lights-1.1.jar"),
    createBackup: () => api.createBackup("survival"),
    backupLink: () => api.backupLink("survival", backups()[0].id),
    restoreBackup: async () => {
      await settle(api.stop("creative"), 5000);
      const { id } = hands.servers()[1].backups[0];
      await api.restoreBackup("creative", id);
      await vi.advanceTimersByTimeAsync(5000);
      hands.failRestore("creative");
      await vi.advanceTimersByTimeAsync(5000);
    },
    deleteBackup: () => api.deleteBackup("survival", backups()[0].id),
    answerRequest: () => api.answerRequest("survival", hands.servers()[0].requests[0].id, true),
    uploadBackground: () => api.uploadBackground("survival", "join", new File(["GIF89a"], `${S}.gif`)),
    signOut: () => api.signOut(),
    signInCode: async () => {
      await api.signIn("finja", S);
      await api.signInCode(`000000 ${S}`);
      return api.signInCode("S3CR-ETAA-AAAA-AAAA");
    },
    signIn: async () => {
      // The password in the field for the name.
      await api.signIn(S, "wrong");
      await api.signIn("admin", "wrong");
      return api.signIn("admin", S);
    },
  };
  URL.createObjectURL = () => `blob:${S}`;
  URL.revokeObjectURL = () => {};
  const before = await all();
  for (const [name, run] of Object.entries(actions)) {
    if (run) expect(await settle(Promise.resolve(run()), 15_000), name).not.toBeInstanceOf(Error);
    hands.setup.forget();
  }
  const log = await all();
  const kinds = new Set(log.slice(0, log.length - before.length).map((e) => e.kind));
  for (const kind of ["signIn", "signOut", "signInFailed", "recoveryCodeUsed", "passwordWrong", "sessionEnded", "otherSessionsEnded", "passwordChanged", "minecraftNameSet", "minecraftNameRemoved", "playerForgotten", "accountAdded", "accountChanged", "accountRemoved", "handedOver", "ownerTaken", "ownerGiven", "ownerGivenUp", "serverAdded", "serverRemoved", "started", "stopped", "restarted", "countdownPlanned", "countdownCancelled", "crashRestart", "callSwitched", "maintenanceOn", "maintenanceOff", "settingsSaved", "command", "commandSaved", "commandChanged", "commandRemoved", "kicked", "banned", "banEnded", "unbanned", "listed", "unlisted", "deopped", "accepted", "linkMade", "linkEnded", "joinedByLink", "modUploaded", "modSwitched", "modRemoved", "backupMade", "backupDeleted", "backupDownloaded", "backupRestored", "restoreFailed", "discordTokenSet", "discordTokenReplaced", "discordTokenRemoved"] as const) expect(kinds, kind).toContain(kind);
  const text = JSON.stringify(log);
  expect(text).not.toContain(S);
  expect(text).not.toMatch(/S3CR-?ET/);
  expect(addresses.map((token) => token.length)).toEqual([32, 32]);
  for (const token of addresses) expect(text).not.toContain(token);
  expect(text).not.toMatch(/:\/\/|data:/);

  hands.saveSession(null);
  await settle(api.sendSetupCode(SAMPLE_SETUP_CODE));
  const server = { name: "First", type: "Fabric" as const, version: "26.4.1", memory: 2 };
  expect(await settle(api.finishSetup({ user: "owner", password: `${S} long enough`, discordToken: `${S}.${S}.${S}`, eula: true, server }), 20_000)).toMatchObject({ status: "signedIn" });
  expect((await all()).map((e) => e.kind)).toEqual(["serverAdded", "discordTokenSet", "setUp"]);
  expect(JSON.stringify(await all())).not.toMatch(new RegExp(`${S}|${SAMPLE_SETUP_CODE}`));
  Reflect.deleteProperty(URL, "createObjectURL");
  Reflect.deleteProperty(URL, "revokeObjectURL");
});

test.each([
  ["say hi all", "say hi all"],
  ["/gamemode creative Mossfox", "gamemode creative Mossfox"],
  ["list", "list"],
  ["login", "login"],
  ["login pass", "login …"],
  ["w Mossfox pass", "w …"],
  ["execute as @a at @s run say hi", "execute as @a at @s run say hi"],
  ["execute as @a run lp user x", "execute as @a run lp …"],
  ["execute as @a RUN login pass", "execute as @a RUN login …"],
  ["say read https://example.org/x now", "say read … now"],
  ["say 1.5 or 2, a:b", "say 1.5 or 2, a:b"],
  ["say is it 1.21.4? yes, at 12:30", "say is it 1.21.4? yes, at 12:30"],
  ["say example.org:8443/x example.org?code=x", "say … …"],
  ["login\u00a0pass", "login …"],
  [`say ${"a".repeat(300)}`, `say ${"a".repeat(196)}…`],
])("the command %s is logged as %s", (typed, logged) => expect(commandText(typed)).toBe(logged));

test("each action is there once, with who did it, also when two press at once", async () => {
  const { api, hands, settle, since } = setup();
  const by = { id: "a4", name: "admin" };
  const kinds = async (work: () => Promise<unknown>) => (await since(work)).map((e) => [e.kind, e.by]);
  expect(await kinds(() => settle(Promise.all([api.start("creative"), api.start("creative")]), 5000))).toEqual([["started", by]]);
  expect(await kinds(() => settle(api.start("creative")))).toEqual([]);
  expect(await kinds(() => settle(Promise.all([api.restart("creative"), api.restart("creative")]), 9000))).toEqual([["restarted", by]]);
  expect(await kinds(() => settle(Promise.all([api.createBackup("creative"), api.createBackup("creative")]), 9000))).toEqual([["backupMade", by]]);
  expect(await kinds(() => api.command("creative", "stop").then(() => vi.advanceTimersByTimeAsync(5000)))).toEqual([["command", by]]);
  expect(await kinds(() => api.command("creative", "list").catch(() => {}))).toEqual([]);
  expect(await kinds(async () => {
    await api.plan("survival", "restart", 5, "");
    await vi.advanceTimersByTimeAsync(20_000);
  })).toEqual([["countdownPlanned", by], ["restarted", by]]);
  // Nobody pressed anything.
  expect(await kinds(() => {
    hands.hurry("survival", 3);
    return vi.advanceTimersByTimeAsync(20_000);
  })).toEqual([["backupMade", "schedule"]]);
  hands.change("creative", { state: "online" });
  expect(await kinds(async () => hands.change("creative", { state: "crashed" }))).toEqual([["crashed", "server"]]);
});

test("what changes nothing or fails is not logged", async () => {
  const { api, hands, settle, since } = setup();
  // Forever twice is one ban.
  await settle(api.ban("survival", "xX_griefer_Xx", ""));
  hands.expirePassword();
  const added = await since(async () => {
    await settle(api.allow("survival", "mossfox"));
    await settle(api.disallow("survival", "Nobody"));
    await settle(api.unban("survival", "Nobody"));
    await settle(api.ban("survival", "XX_griefer_xx", ""));
    await settle(api.kick("survival", "Nobody", ""));
    await settle(api.setRestartAfterCrash("survival", true));
    await settle(api.saveSettings("survival", {}));
    await settle(api.cancelPlan("survival"));
    await settle(api.removeServer("creative"));
    await settle(api.deleteBackup("survival", hands.servers()[0].backups[0].id));
    await settle(api.backupLink("survival", hands.servers()[0].backups[0].id));
    as("jonas");
    await settle(api.endOtherSessions());
    await settle(api.stop("survival"));
    justSignedIn();
  });
  expect(added).toEqual([]);
});

test("a failed sign in names the account only when there is one", async () => {
  const { api, settle, since } = setup();
  as("");
  const tried = async () => {
    await settle(api.signIn("MIRA", "wrong"));
    await settle(api.signIn("hunter2 hunter2", "wrong"));
  };
  as("admin");
  expect((await since(tried)).map((e) => e.by)).toEqual([{ id: "a2", name: "mira" }, "unknown"]);
});

test("wrong sign ins of ten minutes are one entry with a count that stays in its place", async () => {
  const { api, hands, settle, all } = setup();
  const fail = async (name: string, times: number) => {
    for (let i = 0; i < times; i++) await settle(api.signIn(name, "wrong"), 500);
  };
  await fail("mira", 3);
  hands.act("jonas", { kind: "signIn" });
  await fail("nobody", 2);
  await fail("somebody", 2);
  await fail("MIRA", 2);
  const newest = async (count: number) => (await all()).slice(0, count).map((e) => [e.kind, typeof e.by === "string" ? e.by : e.by.name, "count" in e && e.count]);
  const now = [["signInFailed", "unknown", 4], ["signIn", "jonas", false], ["signInFailed", "mira", 5]];
  expect(await newest(3)).toEqual(now);
  await vi.advanceTimersByTimeAsync(10 * 60_000);
  await fail("mira", 1);
  expect(await newest(4)).toEqual([["signInFailed", "mira", 1], ...now]);
});

test("a wrong password in a session is counted apart, and the twentieth in a row ends it", async () => {
  const { api, hands, settle, all } = setup();
  as(JSON.stringify({ name: "owner", admin: true, typedAt: Date.now() }));
  const heard: string[] = [];
  api.connect(({ type }) => heard.push(type));
  const newest = async (count: number) => (await all()).slice(0, count).map((e) => [e.kind, typeof e.by === "object" && e.by.name, "count" in e && e.count]);
  const questions = [() => own(api).confirmPassword("wrong"), () => own(api).changePassword("wrong", "long enough"), () => api.handOver("a4", typed("wrong"))];
  for (const ask of questions) expect(await settle(ask(), 500)).toBeNull();
  expect(await newest(1)).toEqual([["passwordWrong", "owner", 3]]);
  // A right one starts over.
  await settle(own(api).confirmPassword("long enough"), 500);
  const wrong = async (times: number) => {
    for (let i = 0; i < times; i++) expect(await settle(own(api).confirmPassword("wrong"), 500)).toBeNull();
  };
  await wrong(19);
  expect([hands.session().status, await newest(1)]).toEqual(["signedIn", [["passwordWrong", "owner", 22]]]);
  expect(heard).not.toContain("ended");
  expect(await settle(own(api).confirmPassword("wrong"), 500)).toBeInstanceOf(Error);
  expect([hands.session().status, heard.at(-1)]).toEqual(["signedOut", "ended"]);
  justSignedIn();
  expect(await newest(2)).toEqual([["triedTooOften", "owner", false], ["passwordWrong", "owner", 23]]);
  // The next session starts at none.
  await wrong(1);
});

test("a changed account says which part, saved settings say which tabs", async () => {
  const { api, settle, since } = setup();
  const change = (values: Parameters<typeof api.changeAccount>[1]) => () => settle(api.changeAccount("a2", values));
  const parts = async (work: () => Promise<unknown>) => (await since(work))[0];
  expect(await parts(change({ servers: { survival: "helper", creative: "moderator" } }))).toMatchObject({ account: "mira", parts: ["role"], role: { moderator: 1, helper: 1 } });
  expect(await parts(change({ servers: { creative: null }, password: "long enough" }))).toMatchObject({ parts: ["servers", "password"], role: { moderator: 0, helper: 1 } });
  expect(await parts(change({ admin: true }))).toMatchObject({ parts: ["role"], role: "admin" });
  // A password alone names none.
  expect(await parts(change({ password: "long enough" }))).not.toHaveProperty("role");
  // Those of an admin count again later.
  expect(await parts(change({ servers: { creative: "helper" } }))).toMatchObject({ parts: ["servers"], role: "admin" });
  expect(await parts(change({ servers: { creative: null }, password: "long enough" }))).toMatchObject({ parts: ["servers", "password"], role: "admin" });
  expect(await parts(() => settle(api.addAccount({ name: "nils", password: "long enough", admin: false, servers: { creative: "moderator", gone: "helper" } })))).toMatchObject({ kind: "accountAdded", account: "nils", role: { moderator: 1, helper: 0 } });
  expect(await parts(() => settle(api.saveSettings("survival", { rules: { weather: false }, map: { public: true }, general: {} })))).toMatchObject({ kind: "settingsSaved", tabs: ["minecraft", "pages"], server: { name: "Survival" } });
  expect(await parts(() => settle(api.saveSettings("survival", { discord: { status: false } })))).toMatchObject({ kind: "settingsSaved", tabs: ["discord"] });
});

test("a role on a removed server is no change, and saving an account as it is does nothing", async () => {
  const { api, settle, since } = setup();
  await settle(api.removeServer("creative"));
  const roles = { survival: "moderator", creative: "moderator", constructor: "helper", modded: null } as const;
  expect(await since(() => settle(api.changeAccount("a2", { admin: false, servers: roles, password: "long enough" })))).toMatchObject([{ parts: ["password"] }]);
  expect(await since(() => settle(api.changeAccount("a2", { admin: false, servers: roles })))).toEqual([]);
});

test("restart after a crash has its own entry, also from the settings", async () => {
  const { api, settle, since } = setup();
  const saved = (general: { restartAfterCrash: boolean; address?: string }) => since(() => settle(api.saveSettings("survival", { general })));
  expect(await saved({ restartAfterCrash: false })).toMatchObject([{ kind: "crashRestart", on: false }]);
  expect(await saved({ restartAfterCrash: false })).toEqual([]);
  expect(await saved({ restartAfterCrash: true, address: "play.example.org" })).toMatchObject([{ kind: "settingsSaved", tabs: ["general"] }, { kind: "crashRestart", on: true }]);
});

test("every filter narrows the whole log, also together, and pages meet without a gap", async () => {
  const { api, all } = setup();
  const everything = await all();
  expect(everything.length).toBeGreaterThan(50);
  expect(everything.map((e) => e.at)).toEqual(everything.map((e) => e.at).toSorted((a, b) => b - a));
  expect(new Set(everything.map((e) => e.id)).size).toBe(everything.length);
  const first = await api.activity({});
  expect([first.entries.length, first.more]).toEqual([50, true]);
  expect(first.people.map(({ id, name, removed }) => [id, name, removed])).toEqual([["a4", "admin", false], ["a3", "jonas", false], ["a2", "mira", false], ["a0", "tobi", true]]);
  expect(first.people[0].last).toBe(everything.find((e) => typeof e.by === "object" && e.by.name === "admin")!.at);
  expect(first.servers.map((s) => s.id)).toContain("winter-event");

  const some = async (filter: ActivityFilter, is: (entry: Activity) => boolean) => {
    const found = await all(filter);
    expect(found.length).toBeGreaterThan(0);
    expect(found).toEqual(everything.filter(is));
  };
  const mira = (e: Activity) => typeof e.by === "object" && e.by.name === "mira";
  await some({ server: "creative" }, (e) => e.server?.id === "creative");
  await some({ person: "a2" }, mira);
  await some({ groups: ["backups"] }, (e) => e.kind.startsWith("backup"));
  await some({ groups: ["backups", "settings"] }, (e) => e.kind.startsWith("backup") || ["settingsSaved", "crashRestart", "discordTokenSet"].includes(e.kind));
  await some({ server: "survival", person: "a2", groups: ["players"] }, (e) => mira(e) && e.server?.id === "survival");
  // The first page already reaches past the newest 50 of all.
  expect((await api.activity({ groups: ["players"] })).entries.at(-1)!.at).toBeLessThan(first.entries.at(-1)!.at);
  for (const none of [{ server: "constructor" }, { person: "constructor" }, { person: "mira" }, { person: "unknown" }]) expect(await all(none)).toEqual([]);
});

test("a moderator and a helper get nothing, neither the log nor a live event", async () => {
  const { api, hands } = setup();
  const heard = new Map<string, ServerEvent["type"][]>();
  for (const name of ["admin", "mira", "jonas"]) {
    as(name);
    heard.set(name, []);
    api.connect(({ type }) => void (type === "activity" && heard.get(name)!.push(type)));
    if (name !== "admin") await expect(api.activity({}), name).rejects.toThrow("Not allowed");
  }
  await api.answerRequest("survival", "r1", true);
  hands.act("mira", { kind: "signIn" });
  expect([...heard.values()]).toEqual([["activity", "activity"], [], []]);
  as("");
  await expect(api.activity({})).rejects.toThrow("Not allowed");
});

test("entries keep their names when the server and the account are gone or renamed", async () => {
  const { api, hands, settle, all } = setup();
  hands.act("mira", { kind: "listed", player: "Mossfox" }, "creative");
  const [entry] = await all();
  expect(entry).toMatchObject({ by: { name: "mira" }, server: { id: "creative", name: "Creative" }, playerThere: true });
  hands.change("creative", { name: "Other" });
  await settle(api.removeServer("creative"));
  await settle(api.removeAccount("a2"));
  const same = (await all()).find((e) => e.id === entry.id);
  expect(same).toEqual({ ...entry, playerThere: false });
  expect((await all({ person: "a2", server: "creative" }))[0]).toEqual(same);
  expect((await all()).slice(0, 2)).toMatchObject([{ kind: "accountRemoved", account: "mira" }, { kind: "serverRemoved", server: { name: "Other" } }]);
});

test("a removed account is marked, and who has its name now is someone else", async () => {
  const { api, hands, settle, all } = setup();
  await settle(api.removeAccount("a2"));
  await settle(api.addAccount({ name: "mira", password: "long enough", admin: false, servers: {} }));
  hands.act("mira", { kind: "signIn" });
  const people = (await api.activity({})).people.filter(({ name }) => name === "mira");
  expect(people.map(({ id, removed }) => [id, removed])).toEqual([["a8", false], ["a2", true]]);
  expect(await all({ person: "a8" })).toMatchObject([{ kind: "signIn", by: { id: "a8", name: "mira" } }]);
  expect((await all({ person: "a2" })).length).toBeGreaterThan(1);
});

test("an answer cannot change the log, and entries leave after 90 days", async () => {
  const { all } = setup();
  const [first] = await all();
  first.at = 0;
  const count = (await all()).length;
  expect((await all())[0].at).toBeGreaterThan(0);
  vi.setSystemTime(Date.now() + 50 * DAY);
  justSignedIn();
  const later = await all();
  expect(later.length).toBeLessThan(count);
  expect(later.length).toBeGreaterThan(0);
  expect(later.every((e) => e.at >= Date.now() - 90 * DAY)).toBe(true);
});
