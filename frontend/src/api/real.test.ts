import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { ApiError, NotBuiltError } from "./confirm";
import { createRealApi } from "./real";
import { typed } from "./testOwn";
import type { Api, SetupValues } from "./types";

const NOT_BUILT = [
  "announce", "cancelPlan", "closeReport", "createBackup", "forgetPlayer", "plan", "removeMod",
  "report", "restoreBackup", "switchMod", "uploadBackground", "uploadMod",
];

const api = createRealApi();
let answer: unknown;
const send = vi.fn<typeof fetch>(async () => (answer === undefined ? new Response(null, { status: 204 }) : new Response(JSON.stringify(answer))));
beforeEach(() => {
  answer = null;
  send.mockClear();
  vi.stubGlobal("fetch", send);
  vi.stubGlobal("EventSource", class { close() {} });
});
afterEach(() => vi.unstubAllGlobals());

test("what the backend cannot do yet is this list, and it asks for nothing and makes nothing up", async () => {
  const found: string[] = [];
  for (const key of Object.keys(api) as (keyof Api)[]) {
    send.mockClear();
    const work = (api[key] as (...args: unknown[]) => unknown)(key === "activity" || key === "connect" ? () => {} : "x", "x");
    const error = await Promise.resolve(work).catch((error: unknown) => error);
    if (error instanceof NotBuiltError) {
      found.push(key);
      expect(send, key).not.toHaveBeenCalled();
    }
  }
  expect(found.toSorted()).toEqual(NOT_BUILT);
});

const values: SetupValues = { user: "nora", password: "long enough", discordToken: "", eula: true, server: { name: "One", type: "Fabric", version: "26.4.1", memory: 2 } };
const calls: [name: string, work: () => Promise<unknown>, method: string, address: string, body?: object][] = [
  ["session", () => api.session(), "GET", "/api/session"],
  ["signIn", () => api.signIn("nora", "pw"), "POST", "/api/session", { name: "nora", password: "pw" }],
  ["signInCode", () => api.signInCode("123456"), "POST", "/api/session/code", { code: "123456" }],
  ["confirmPassword", () => api.confirmPassword("a1", typed("pw")), "POST", "/api/session/confirm", { account: "a1", password: "pw" }],
  ["signOut", () => api.signOut(), "DELETE", "/api/session"],
  ["sessions", () => api.sessions(), "GET", "/api/sessions"],
  ["endSession", () => api.endSession("a/b"), "DELETE", "/api/sessions/a%2Fb"],
  ["endOtherSessions", () => api.endOtherSessions(), "DELETE", "/api/sessions"],
  ["changePassword", () => api.changePassword("a1", typed("old"), "new"), "POST", "/api/session/password", { account: "a1", current: "old", next: "new" }],
  ["setMinecraftName", () => api.setMinecraftName(null), "PUT", "/api/session/minecraftName", { name: null }],
  ["setupAccess", () => api.setupAccess(), "GET", "/api/setup"],
  ["sendSetupCode", () => api.sendSetupCode("K7QM"), "POST", "/api/setup/code", { code: "K7QM" }],
  ["setupInfo", () => api.setupInfo(), "GET", "/api/setup/info"],
  ["finishSetup", () => api.finishSetup(values), "POST", "/api/setup", values],
  ["accounts", () => api.accounts(), "GET", "/api/accounts"],
  ["addAccount", () => api.addAccount({ name: "nora", password: "pw", admin: true, servers: {} }), "POST", "/api/accounts", { name: "nora", password: "pw", admin: true, servers: {} }],
  ["changeAccount", () => api.changeAccount("a?1", { servers: { one: null } }), "PATCH", "/api/accounts/a%3F1", { servers: { one: null } }],
  ["removeAccount", () => api.removeAccount("a1"), "DELETE", "/api/accounts/a1"],
  ["handOver", () => api.handOver("a1", typed("pw")), "POST", "/api/owner", { id: "a1", password: "pw" }],
  ["giveOwner", () => api.giveOwner("a1", typed("pw")), "POST", "/api/owners", { id: "a1", password: "pw" }],
  ["takeOwner", () => api.takeOwner("a1", typed("pw")), "POST", "/api/owners/take", { id: "a1", password: "pw" }],
  ["giveUpOwner", () => api.giveUpOwner("a1", typed("pw")), "POST", "/api/owners/giveUp", { account: "a1", password: "pw" }],
  ["discord", () => api.discord(), "GET", "/api/discord"],
  ["setDiscordToken", () => api.setDiscordToken("one.two.three"), "PUT", "/api/discord/token", { token: "one.two.three" }],
  ["removeDiscordToken", () => api.removeDiscordToken(), "DELETE", "/api/discord/token"],
  ["settings", () => api.settings("a/b"), "GET", "/api/servers/a%2Fb/settings"],
  ["saveSettings", () => api.saveSettings("one", { join: { note: "off" } }), "PATCH", "/api/servers/one/settings", { join: { note: "off" } }],
  ["player", () => api.player("a/b", "Mossfox"), "GET", "/api/servers/a%2Fb/players/Mossfox"],
  ["playHours", () => api.playHours("a/b"), "GET", "/api/servers/a%2Fb/playHours"],
  ["setRestartAfterCrash", () => api.setRestartAfterCrash("a/b", false), "PUT", "/api/servers/a%2Fb/restartAfterCrash", { on: false }],
  ["maintenance", () => api.maintenance("a/b"), "GET", "/api/servers/a%2Fb/maintenance"],
  ["startMaintenance", () => api.startMaintenance("one", { players: ["Mossfox"], message: "Back soon" }, true), "PUT", "/api/servers/one/maintenance", { players: ["Mossfox"], message: "Back soon", kick: true }],
  // The undo of turning it off.
  ["startMaintenance", () => api.startMaintenance("one", {}, false), "PUT", "/api/servers/one/maintenance", { kick: false }],
  ["endMaintenance", () => api.endMaintenance("one"), "DELETE", "/api/servers/one/maintenance"],
  ["command", () => api.command("a/b", "list"), "POST", "/api/servers/a%2Fb/command", { command: "list" }],
  // One of a mod keeps its slash.
  ["command", () => api.command("one", "/wand"), "POST", "/api/servers/one/command", { command: "//wand" }],
  ["saveCommand", () => api.saveCommand("one", { id: "c1", name: "Wand", command: "//wand" }), "POST", "/api/servers/one/commands", { id: "c1", name: "Wand", command: "//wand" }],
  ["removeCommand", () => api.removeCommand("one", "a/b"), "DELETE", "/api/servers/one/commands/a%2Fb"],
  ["invite", () => api.invite("a/b?c"), "GET", "/api/join/a%2Fb%3Fc"],
  ["requestJoin", () => api.requestJoin("a/b?c", "Mossfox", "Hi"), "POST", "/api/join/a%2Fb%3Fc", { name: "Mossfox", note: "Hi" }],
  ["allow", () => api.allow("a/b", "Mossfox"), "PUT", "/api/servers/a%2Fb/whitelist/Mossfox"],
  ["allow back", () => api.allow("one", "Mossfox", true), "PUT", "/api/servers/one/whitelist/Mossfox?back=1"],
  ["allow from a page", () => api.allow("one", "Mossfox", false, true), "PUT", "/api/servers/one/whitelist/Mossfox?page=1"],
  ["disallow", () => api.disallow("one", "a/b"), "DELETE", "/api/servers/one/whitelist/a%2Fb"],
  ["joinAnswer", () => api.joinAnswer("a/b?c"), "GET", "/api/join/answer/a%2Fb%3Fc"],
  ["makeLink", () => api.makeLink("a/b", { name: "", lasts: null, uses: null, direct: false, note: "off" }), "POST", "/api/servers/a%2Fb/links", { name: "", lasts: null, uses: null, direct: false, note: "off" }],
  ["endLink", () => api.endLink("one", "a/b"), "DELETE", "/api/servers/one/links/a%2Fb"],
  ["kick", () => api.kick("a/b", ".Steve", "Idle"), "POST", "/api/servers/a%2Fb/players/.Steve/kick", { reason: "Idle" }],
  ["ban", () => api.ban("one", "Mossfox", "", 3_600_000, { name: "moss.f", server: "Mossfox & Friends" }), "PUT", "/api/servers/one/bans/Mossfox", { reason: "", lasts: 3_600_000, inDiscord: { name: "moss.f", server: "Mossfox & Friends" } }],
  // Forever, and not in Discord.
  ["ban", () => api.ban("one", ".Steve", "Griefing"), "PUT", "/api/servers/one/bans/.Steve", { reason: "Griefing", lasts: null, inDiscord: null }],
  ["ban from a page", () => api.ban("one", "Mossfox", "", null, null, true), "PUT", "/api/servers/one/bans/Mossfox?page=1", { reason: "", lasts: null, inDiscord: null }],
  ["unban", () => api.unban("one", ".Steve"), "DELETE", "/api/servers/one/bans/.Steve"],
  ["deop", () => api.deop("a/b", ".Steve"), "DELETE", "/api/servers/a%2Fb/operators/.Steve"],
  ["answerRequest", () => api.answerRequest("one", "r/1", true), "POST", "/api/servers/one/requests/r%2F1", { accept: true }],
  ["answerRequest", () => api.answerRequest("one", "r1", false), "POST", "/api/servers/one/requests/r1", { accept: false }],
  ["deleteBackup", () => api.deleteBackup("one", "a/b"), "DELETE", "/api/servers/one/backups/a%2Fb"],
  ["addServer", () => api.addServer(values.server), "POST", "/api/servers", values.server],
  ["removeServer", () => api.removeServer("one/two"), "DELETE", "/api/servers/one%2Ftwo"],
  ["calls", () => api.calls(), "GET", "/api/calls"],
  ["saveCalls", () => api.saveCalls({ skins: false }), "PATCH", "/api/calls", { skins: false }],
  ["activity", () => api.activity({}), "GET", "/api/activity?"],
  ["activity", () => api.activity({ server: "a&b", person: "p1", groups: ["accounts", "server"] }, "7"), "GET", "/api/activity?server=a%26b&person=p1&groups=accounts%2Cserver&before=7"],
];

test.each(calls)("%s goes to its address", async (_, work, method, address, body) => {
  answer = { anything: 1 };
  expect(await work()).toEqual(answer);
  expect(send).toHaveBeenCalledOnce();
  const [to, init] = send.mock.lastCall!;
  expect([to, init?.method, init?.body === undefined ? undefined : JSON.parse(String(init.body))]).toEqual([address, method, body]);
});

test("a strange name of a player stays one part of the address, and one that leads elsewhere is never sent", async () => {
  const all = (name: string) => [() => api.kick("one", name, ""), () => api.ban("one", name, ""), () => api.unban("one", name), () => api.deop("one", name), () => api.answerRequest("one", name, true)];
  for (const name of ["a/b", "a%2Fb", "../two", "a?b#c", "@a"]) {
    for (const work of all(name)) {
      await work();
      const parts = String(send.mock.lastCall![0]).split("/");
      expect(parts.length, name).toBe(parts.at(-1) === "kick" ? 7 : 6);
      expect(decodeURIComponent(parts[5])).toBe(name);
      expect(new URL(parts.join("/"), "http://example.org").pathname).toBe(parts.join("/"));
    }
  }
  send.mockClear();
  for (const name of ["", ".", ".."]) for (const work of all(name)) await expect(work()).rejects.toMatchObject({ code: "unknown" });
  expect(send).not.toHaveBeenCalled();
});

test("the answers are those of the contract: null for a wrong password, a boolean for a name, nothing for a change", async () => {
  expect(await api.signIn("nora", "pw")).toBeNull();
  expect(await api.confirmPassword("a1", typed("pw"))).toBeNull();
  expect(await api.changePassword("a1", typed("old"), "new")).toBeNull();
  expect(await api.handOver("a1", typed("pw"))).toBeNull();
  answer = false;
  expect(await api.setMinecraftName("Mossfox")).toBe(false);
  answer = undefined;
  expect(await api.endOtherSessions()).toBeUndefined();
});

test("a face has an address only for a name that Mojang could know", () => {
  expect(["Mossfox", "..", "@a", "a/b", "moss fox"].map(api.face)).toEqual(["/api/faces/Mossfox", null, null, null, null]);
  expect(send).not.toHaveBeenCalled();
});

test("a wrong code comes with how far the clocks are apart, and without a time from the backend with nothing", async () => {
  const at = (ms: number) => send.mockResolvedValueOnce(new Response("null", { headers: { date: new Date(Date.now() + ms).toUTCString() } }));
  for (const ms of [90_000, -90_000]) {
    at(ms);
    const wrong = await api.signInCode("123456");
    expect(wrong).toEqual({ status: "wrong", clockOff: expect.any(Number) });
    expect(Math.abs((wrong as { clockOff: number }).clockOff - 90_000)).toBeLessThan(3000);
  }
  expect(await api.signInCode("123456")).toEqual({ status: "wrong", clockOff: 0 });
});

test("no other public page is there yet, and an id that leads elsewhere is no id", async () => {
  expect([await api.status("one"), await api.map("one"), await api.reportPage("one")]).toEqual([null, null, null]);
  await expect(api.removeAccount("..")).rejects.toBeInstanceOf(ApiError);
  expect(send).not.toHaveBeenCalled();
});

test("a code goes along with the password in the same call, and none is left out", async () => {
  const answers = typed("pw", "123456");
  for (const work of [() => api.confirmPassword("a1", answers), () => api.changePassword("a1", answers, "new"), () => api.handOver("a1", answers), () => api.giveOwner("a1", answers), () => api.takeOwner("a1", answers), () => api.giveUpOwner("a1", answers)]) {
    send.mockClear();
    await work();
    expect(send).toHaveBeenCalledOnce();
    expect(JSON.parse(String(send.mock.lastCall![1]!.body)), String(work)).toMatchObject({ code: "123456" });
  }
});

test("the address of a download is only the text", async () => {
  answer = { address: "/api/backups/x" };
  expect(await api.backupLink("one", "a/b")).toBe("/api/backups/x");
  expect(send).toHaveBeenCalledWith("/api/servers/one/backups/a%2Fb/download", expect.objectContaining({ method: "POST", body: undefined }));
});
