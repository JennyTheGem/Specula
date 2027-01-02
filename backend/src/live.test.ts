import { mkdtempSync, rmSync } from "node:fs";
import { get, type IncomingMessage } from "node:http";
import { connect, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, onTestFinished, test, vi } from "vitest";
import type { Server, ServerEvent } from "../../shared/server.ts";
import { serverFor } from "../../shared/visible.ts";
import { UNUSED } from "./auth/sessions.ts";
import { accountOf } from "./auth/gate.ts";
import { openDb, openExisting } from "./db.ts";
import { LOOK, MAX_STREAMS, MAX_WAITING } from "./live.ts";
import { allServers } from "./servers.ts";
import { filledApp, PASSWORD } from "./testAccounts.ts";

beforeEach(() => void vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] }));
afterEach(() => void vi.useRealTimers());
/** Whatever is under way arrives. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
const later = async (ms = LOOK) => {
  vi.advanceTimersByTime(ms);
  await settle();
};

/** The filled app with a clock to move. as opens a browser where someone is signed in. */
async function filled(given: Parameters<typeof filledApp>[0] = {}) {
  const time = { now: Date.UTC(2026, 11, 27) };
  const all = await filledApp({ clock: () => time.now, ...given });
  const as = async (name: string) => {
    const page = all.open();
    await page.signIn(name);
    return page;
  };
  /** The live data of someone in a browser of their own. */
  const hear = async (name: string) => (await as(name)).listen();
  return { ...all, time, as, hear };
}
/** With its database in a file, and a second connection to it, as a command on the machine has. */
async function onDisk() {
  const folder = mkdtempSync(join(tmpdir(), "specula-live-"));
  const file = join(folder, "specula.db");
  const db = openDb(file);
  const all = await filled({ db });
  const other = openExisting(file);
  onTestFinished(() => {
    other.close();
    db.close();
    rmSync(folder, { recursive: true, force: true });
  });
  return { ...all, other };
}

const SURVIVAL: Server = {
  id: "survival",
  name: "survival",
  type: "Fabric",
  version: "1.21.11",
  world: null,
  address: "",
  accent: null,
  icon: null,
  state: "offline",
  since: 0,
  trouble: null,
  restartAfterCrash: true,
  nextTryAt: null,
  stopOnLowDisk: true,
  restartNeeded: false,
  maxPlayers: 20,
  memory: { used: 0, limit: 4, saved: 4 },
  cpu: 0,
  online: [],
  onlineKnown: true,
  whitelist: [],
  banned: [],
  operators: [],
  requests: [],
  links: [],
  joinNote: "optional",
  reports: null,
  discordBans: null,
  discordNames: [],
  backups: [],
  backingUp: false,
  restoring: null,
  restored: null,
  map: null,
  countdown: null,
  maintenance: null,
  commands: [],
  nextJob: null,
  mods: null,
};
const ENDED = [{ type: "ended" }];

test("at the start everyone gets what they may see, then ready", async () => {
  const { hear, ids, parts } = await filled();
  parts.db.prepare("UPDATE accounts SET minecraftName = 'Mossfox', minecraftUuid = ? WHERE id = ?").run("0".repeat(36), ids.adam);
  const server = (what: Partial<Server> = {}) => ({ type: "server", server: { ...SURVIVAL, ...what } });
  const owner = { type: "owner", id: ids.olivia };
  const [skins, password, ready] = [{ type: "skins", on: true }, { type: "password", own: true }, { type: "ready" }];
  expect((await hear("jonas")).heard()).toEqual([server({ links: [], joinNote: null }), skins, password, ready]);
  expect((await hear("mira")).heard()).toEqual([server(), skins, password, ready]);
  const creative = server({ id: "creative", name: "creative" });
  expect((await hear("adam")).heard()).toEqual([server(), creative, owner, skins, password, { type: "minecraftName", name: "Mossfox" }, ready]);
  expect((await hear("olivia")).heard()).toEqual([server(), creative, owner, skins, password, { type: "minecraftName", name: null }, ready]);
});

test("a server is as it was written last, for everyone who sees it", async () => {
  const { hear, parts } = await filled();
  parts.db.exec("UPDATE servers SET state = 'crashed', stateSince = 5, trouble = 'unclean' WHERE id = 'survival'");
  for (const name of ["jonas", "olivia"]) expect((await hear(name)).heard()[0]).toMatchObject({ server: { id: "survival", state: "crashed", since: 5, trouble: "unclean" } });
});

test("the address of a server is the name people reach Specula by", async () => {
  const { app, open, parts } = await filled({ config: { publicUrl: "http://panel.example.org:9000" } });
  const addresses = () => allServers(parts).map(({ address }) => address);
  expect(addresses()).toEqual(["panel.example.org", "panel.example.org"]);
  parts.db.exec("UPDATE servers SET port = 25565 WHERE id = 'survival'; UPDATE servers SET port = 25566 WHERE id = 'creative'");
  expect(addresses()).toEqual(["panel.example.org", "panel.example.org:25566"]);
  const page = open();
  const headers = { host: "panel.example.org:9000", origin: "http://panel.example.org:9000", "x-specula": "1" };
  const { cookies } = await app.inject({ method: "POST", url: "/api/session", headers, payload: { name: "jonas", password: PASSWORD } });
  for (const { name, value } of cookies) page.cookies.set(name, value);
  expect((await page.listen(headers)).heard()[0]).toMatchObject({ server: { address: "panel.example.org" } });
  parts.live.close();
});

test("without a session there is one ended, and the answer is over", async () => {
  const { open, as } = await filled();
  const signedOut = await as("jonas");
  const copy = open();
  signedOut.cookies.forEach((value, name) => copy.cookies.set(name, value));
  await signedOut.send("DELETE", "/api/session");
  for (const page of [open(), copy]) {
    const { answer, text, over } = await page.listen();
    await settle();
    expect([answer.statusCode, text(), over()]).toEqual([200, 'data: {"type":"ended"}\n\n', true]);
    // Whole at once and no stream, which would hold more memory for someone who never reads it.
    expect(answer.headers["content-length"]).toBe("24");
  }
});

test("with a password that someone else set only that is told, and the answer is over", async () => {
  const { fill, hear } = await filled();
  await fill.account("lotte", { admin: true, ownPassword: false });
  const { text, over } = await hear("lotte");
  await settle();
  expect([text(), over()]).toEqual(['data: {"type":"password","own":false}\n\n', true]);
});

test("the answer has the headers of a stream and those of the shield, and there is none for HEAD", async () => {
  const { as } = await filled();
  const page = await as("jonas");
  const { headers } = (await page.listen()).answer;
  expect(headers).toMatchObject({ "content-type": "text/event-stream", "x-accel-buffering": "no", "cache-control": "no-store", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer" });
  expect(headers["content-security-policy"]).toContain("default-src 'none'");
  expect((await page.send("HEAD", "/api/events")).statusCode).toBe(404);
});

test("another page cannot listen", async () => {
  const { as } = await filled();
  const page = await as("olivia");
  for (const headers of [{ origin: "https://evil.example.org" }, { "sec-fetch-site": "cross-site" }, { "sec-fetch-site": "same-site" }, { host: "evil.example.org" }] as Record<string, string>[]) {
    const { answer, text } = await page.listen(headers);
    expect([answer.statusCode, text()]).toEqual([403, '{"error":"forbidden"}']);
  }
  expect((await page.listen({ "sec-fetch-site": "same-origin" })).answer.statusCode).toBe(200);
});

test("whatever ends a session ends its streams at once, and nobody else's", async () => {
  const { as, ids } = await filled();
  const [owner, mira, phone] = [await as("olivia"), await as("mira"), await as("mira")];
  const id = async () => ((await mira.send("GET", "/api/sessions")).json() as { id: string; current: boolean }[]).find(({ current }) => !current)!.id;
  const ways: [string, () => Promise<unknown>][] = [
    ["sign out", () => phone.send("DELETE", "/api/session")],
    ["ended elsewhere", async () => mira.send("DELETE", `/api/sessions/${await id()}`)],
    ["the others ended", () => mira.send("DELETE", "/api/sessions")],
    ["someone else signed in there", () => phone.signIn("jonas")],
    ["another role", () => owner.send("PATCH", `/api/accounts/${ids.mira}`, { servers: { survival: "helper" } })],
    ["removed", () => owner.send("DELETE", `/api/accounts/${ids.mira}`)],
  ];
  const stays = await owner.listen();
  for (const [way, act] of ways) {
    await phone.signIn("mira");
    const tabs = [await phone.listen(), await phone.listen()];
    const before = tabs[0].heard();
    await act();
    await settle();
    expect([way, ...tabs.map((tab) => [tab.heard().slice(before.length).at(-1), tab.over()])]).toEqual([way, [...ENDED, true], [...ENDED, true]]);
    if (way === "another role") await mira.signIn("mira");
  }
  expect(stays.over()).toBe(false);
});

test("a new password ends every other session, and what the own browser has open with its old token", async () => {
  const { as } = await filled();
  const [page, other] = [await as("mira"), await as("mira")];
  const [mine, elsewhere] = [await page.listen(), await other.listen()];
  expect((await page.send("POST", "/api/session/password", { account: page.me(), current: PASSWORD, next: "another-long-one" })).statusCode).toBe(200);
  await settle();
  expect([elsewhere.heard().at(-1), elsewhere.over(), mine.over()]).toEqual([...ENDED, true, true]);
  // It is no end: the page connects again with its new token.
  expect(mine.heard()).not.toContainEqual({ type: "ended" });
  expect((await page.listen()).heard().at(-1)).toEqual({ type: "ready" });
});

test("what is open with the old token ends too when the browser is gone before the answer to its new password", async () => {
  const { app, as } = await filled();
  app.addHook("preHandler", async ({ raw, routeOptions }) => {
    if (routeOptions.url !== "/api/session/password") return;
    raw.socket.destroy();
    await new Promise((resolve) => raw.socket.once("close", resolve));
  });
  await app.listen({ port: 0, host: "127.0.0.1" });
  onTestFinished(() => app.close());
  const page = await as("mira");
  const { over } = await page.listen();
  const origin = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
  const headers = { origin, "x-specula": "1", "content-type": "application/json", cookie: [...page.cookies].map((pair) => pair.join("=")).join("; ") };
  await expect(fetch(`${origin}/api/session/password`, { method: "POST", headers, body: JSON.stringify({ account: page.me(), current: PASSWORD, next: "another-long-one" }) })).rejects.toThrow();
  // Without a look: that clock stands still here.
  await expect.poll(over).toBe(true);
});

test("a session that is over by its age ends within one look", async () => {
  const { time, hear } = await filled();
  const { heard, over } = await hear("jonas");
  time.now += 30 * 86_400_000;
  expect(over()).toBe(false);
  await later();
  expect([heard().at(-1), over()]).toEqual([...ENDED, true]);
});

test("an open stream is a use of its session, at most once a minute", async () => {
  const { time, hear, parts } = await filled();
  const { over } = await hear("jonas");
  const usedAt = () => parts.db.prepare("SELECT max(usedAt) FROM sessions").pluck().get();
  const start = time.now;
  time.now += 59_000;
  await later();
  expect(usedAt()).toBe(start);
  for (let day = 0; day < 29; day++) {
    time.now += 86_400_000;
    await later();
    expect(usedAt()).toBe(time.now);
  }
  expect([over(), 29 * 86_400_000 > UNUSED]).toEqual([false, true]);
});

test("what another process writes counts within one look", async () => {
  const { hear, other, ids } = await onDisk();
  const [admin, helper, moderator] = [await hear("adam"), await hear("jonas"), await hear("mira")];
  const since = (from: typeof admin) => {
    const before = from.heard().length;
    // Each server comes again too, in case its links went.
    return () => from.heard().slice(before).filter(({ type }) => type !== "server");
  };
  let [told, silent] = [since(admin), since(helper)];
  await later();
  expect([told(), silent()]).toEqual([[], []]);

  other.prepare("UPDATE owner SET account = ?").run(ids.adam);
  await later();
  expect([told(), silent()]).toEqual([[{ type: "owner", id: ids.adam }, { type: "accounts" }, { type: "activity" }], []]);

  [told, silent] = [since(admin), since(helper)];
  other.prepare("DELETE FROM sessions WHERE account = ?").run(ids.jonas);
  other.prepare("UPDATE accounts SET ownPassword = 0 WHERE id = ?").run(ids.mira);
  await later();
  expect([silent(), helper.over()]).toEqual([ENDED, true]);
  expect([moderator.heard().at(-1), moderator.over()]).toEqual([{ type: "password", own: false }, true]);
  expect([told(), admin.over()]).toEqual([[{ type: "accounts" }, { type: "activity" }], false]);
});

test("an event that comes before the next look goes only to those who may still hear it", async () => {
  const { hear, fill, other, parts } = await onDisk();
  const zoe = await fill.account("zoe", { admin: true });
  const pages = [await hear("olivia"), await hear("adam"), await hear("zoe")];
  const before = pages.map(({ heard }) => heard().length);
  other.exec("DELETE FROM sessions WHERE account = (SELECT id FROM accounts WHERE name = 'adam')");
  other.prepare("UPDATE accounts SET admin = 0 WHERE id = ?").run(zoe);
  parts.live.send({ type: "accounts" });
  await settle();
  expect(pages.map(({ heard, over }, i) => [heard().slice(before[i]), over()])).toEqual([[[{ type: "accounts" }], false], [ENDED, true], [[], false]]);
});

test("every change tells the open pages of those it is for, once", async () => {
  const { as, open, ids, fill, parts } = await filled({ outside: async () => Buffer.from(JSON.stringify({ name: "Mossfox", id: "0".repeat(32) })) });
  const pages = { olivia: await as("olivia"), adam: await as("adam"), mira: await as("mira") };
  const { olivia, adam, mira } = pages;
  const streams = await Promise.all(Object.values(pages).map((page) => page.listen()));
  const phone = open();
  const second = await fill.account("second", { admin: true });
  await fill.account("cora", { coOwner: true });
  const [accounts, activity, sessions] = [{ type: "accounts" }, { type: "activity" }, { type: "sessions" }];
  const settings = ["survival", "creative"].map((serverId) => ({ type: "settings", serverId }));
  const lotte = () => parts.db.prepare<[], string>("SELECT id FROM accounts WHERE name = 'lotte'").pluck().get();
  const both = [...settings, activity];
  /** What happens, and what olivia, adam and mira hear of it. */
  const changes: [string, () => Promise<{ statusCode: number }>, unknown[][]][] = [
    ["a sign in", () => phone.signIn("mira"), [[activity], [activity], [sessions]]],
    ["a sign out", () => phone.send("DELETE", "/api/session"), [[activity], [activity], [sessions]]],
    ["a wrong password", () => phone.signIn("mira", "wrong"), [[activity], [activity], []]],
    ["another one, which only counts up", () => phone.signIn("mira", "wrong"), [[activity], [activity], []]],
    ["a name nobody has", () => phone.signIn("nobody", "wrong"), [[activity], [activity], []]],
    ["a wrong password in a question", () => mira.send("POST", "/api/session/confirm", { account: mira.me(), password: "wrong" }), [[activity], [activity], []]],
    ["the right one", () => mira.send("POST", "/api/session/confirm", { account: mira.me(), password: PASSWORD }), [[], [], []]],
    ["the other sessions, without any", () => mira.send("DELETE", "/api/sessions"), [[], [], []]],
    ["a new account", () => olivia.send("POST", "/api/accounts", { name: "lotte", password: PASSWORD, admin: false, servers: {} }), [[accounts, activity], [accounts, activity], []]],
    ["the same name again", () => olivia.send("POST", "/api/accounts", { name: "lotte", password: PASSWORD, admin: false, servers: {} }), [[], [], []]],
    ["a role", () => adam.send("PATCH", `/api/accounts/${lotte()}`, { servers: { creative: "helper" } }), [[accounts, activity], [accounts, activity], []]],
    ["the same role again", () => adam.send("PATCH", `/api/accounts/${lotte()}`, { servers: { creative: "helper" } }), [[], [], []]],
    ["an account goes", () => adam.send("DELETE", `/api/accounts/${lotte()}`), [[accounts, activity], [accounts, activity], []]],
    ["a Minecraft name", () => adam.send("PUT", "/api/session/minecraftName", { name: "Mossfox" }), [[accounts, ...both], [{ type: "minecraftName", name: "Mossfox" }, accounts, ...both], []]],
    ["the same again", () => adam.send("PUT", "/api/session/minecraftName", { name: "Mossfox" }), [[], [], []]],
    ["none any more", () => adam.send("PUT", "/api/session/minecraftName", { name: null }), [[accounts, ...both], [{ type: "minecraftName", name: null }, accounts, ...both], []]],
    ["another owner", () => olivia.send("POST", "/api/owners", { id: second, password: PASSWORD }), [[accounts, activity], [accounts, activity], []]],
    ["the same one again", () => olivia.send("POST", "/api/owners", { id: second, password: PASSWORD }), [[], [], []]],
    ["one owner less", () => olivia.send("POST", "/api/owners/take", { id: second, password: PASSWORD }), [[accounts, activity], [accounts, activity], []]],
    ["an owner signs in", () => phone.signIn("cora"), [[activity], [activity], []]],
    ["and gives it up", () => phone.send("POST", "/api/owners/giveUp", { account: phone.me(), password: PASSWORD }), [[accounts, activity], [accounts, activity], []]],
    ["a hand over", () => olivia.send("POST", "/api/owner", { id: ids.adam, password: PASSWORD }), Array(2).fill([{ type: "owner", id: ids.adam }, activity]).concat([[]])],
  ];
  const refused = new Set(["the same name again"]);
  for (const [what, act, expected] of changes) {
    const before = streams.map(({ heard }) => heard().length);
    const { statusCode } = await act();
    expect([what, statusCode < 300]).toEqual([what, !refused.has(what)]);
    // Also not once more with the next look.
    await later();
    expect([what, ...streams.map(({ heard }, i) => heard().slice(before[i]))]).toEqual([what, ...expected]);
  }
});

test("an own password is told to that account, and to the admins as a changed account", async () => {
  const { as } = await filled();
  const [admin, page] = [await (await as("adam")).listen(), await as("mira")];
  const [mine, before] = [await page.listen(), admin.heard().length];
  await page.send("POST", "/api/session/password", { account: page.me(), current: PASSWORD, next: "another-long-one" });
  await settle();
  expect(mine.heard().slice(-2)).toEqual([{ type: "ready" }, { type: "password", own: true }]);
  expect(admin.heard().slice(before)).toEqual([{ type: "accounts" }, { type: "activity" }]);
});

test("a Minecraft name that goes with the role or the account changes the settings of every server", async () => {
  const { as, ids, fill, parts } = await filled();
  const olivia = await as("olivia");
  const zoe = await fill.account("zoe", { admin: true });
  const name = (id: string, name: string, digit: string) => parts.db.prepare("UPDATE accounts SET minecraftName = ?, minecraftUuid = ? WHERE id = ?").run(name, digit.repeat(36), id);
  name(ids.adam, "Mossfox", "1");
  name(zoe, "Birkenrinde", "2");
  const { heard } = await olivia.listen();
  const expected = [{ type: "accounts" }, ...["survival", "creative"].map((serverId) => ({ type: "settings", serverId })), { type: "activity" }];
  for (const act of [() => olivia.send("PATCH", `/api/accounts/${ids.adam}`, { admin: false }), () => olivia.send("DELETE", `/api/accounts/${zoe}`)]) {
    const before = heard().length;
    expect((await act()).statusCode).toBe(204);
    await settle();
    expect(heard().slice(before)).toEqual(expected);
  }
});

test("a change is told once it is written, and never when it threw", async () => {
  const { hear, parts } = await filled();
  const { heard } = await hear("olivia");
  const before = heard().length;
  const told = () => heard().slice(before);
  const { sessions, live, log, db } = parts;
  const work = () => {
    live.send({ type: "accounts" });
    log.add("server", { kind: "setUp" });
  };
  expect(() =>
    sessions.change(() => {
      work();
      throw new Error("no");
    }),
  ).toThrow("no");
  await settle();
  expect(told()).toEqual([]);
  const written: boolean[] = [];
  sessions.change(() => {
    work();
    sessions.after(() => written.push(!db.inTransaction));
  });
  await settle();
  expect(written).toEqual([true]);
  expect(told()).toEqual([{ type: "accounts" }, { type: "activity" }]);
  expect(() => db.transaction(() => live.send({ type: "accounts" }))()).toThrow("sessions.change");
});

test("an admin of one server hears all of that, of another what the role there gives, and of the install only that the bot changed", async () => {
  const { hear, fill, ids, parts } = await filled();
  const id = await fill.account("nora", { roles: { survival: "admin", creative: "helper" } });
  fill.server("modded");
  const [nora, adam, jonas] = [await hear("nora"), await hear("adam"), await hear("jonas")];
  const start = (server: string) => ({ type: "server", server: expect.objectContaining({ id: server }) });
  expect(nora.heard()).toEqual([start("survival"), start("creative"), { type: "skins", on: true }, { type: "password", own: true }, { type: "ready" }]);
  // Each field that not everyone gets has something in it.
  const full: Server = { ...SURVIVAL, world: "unknown", whitelist: ["Mossfox"], banned: [{ player: "Finn", until: null, reason: "" }], links: [], reports: [], discordBans: "Our server", discordNames: [{ player: "Mossfox", discord: "mossfox" }], backups: [{ id: "b", at: 1, size: 1, automatic: true, ran: null }], backingUp: true, restoring: { id: "b", at: 1 }, restored: { of: 1, worked: true }, commands: [{ id: "c", name: "day", command: "time set day" }], nextJob: { action: "backup", at: 9, timeZone: "Europe/Berlin" }, mods: [] };
  const about = (serverId: string): ServerEvent[] => [{ type: "server", server: { ...full, id: serverId } }, { type: "log", serverId, lines: [] }, { type: "settings", serverId }, { type: "removed", serverId }];
  const told = async (events: ServerEvent[]) => {
    const before = [nora, adam, jonas].map(({ heard }) => heard().length);
    parts.sessions.change(() => events.forEach((event) => parts.live.send(event)));
    await settle();
    return [nora, adam, jonas].map(({ heard }, i) => heard().slice(before[i]));
  };
  const [own, all, helper] = await told(about("survival"));
  expect([own, all]).toEqual([about("survival"), about("survival")]);
  expect((await told(about("creative")))[0]).toEqual(helper.map((event) => JSON.parse(JSON.stringify(event).replaceAll("survival", "creative").replaceAll('"name":"creative"', '"name":"survival"'))));
  expect(helper.map(({ type }) => type)).toEqual(["server", "removed"]);
  expect(helper[0]).toEqual({ type: "server", server: serverFor(accountOf(parts.db, ids.jonas)!, full) });
  expect((await told(about("modded")))[0]).toEqual([]);
  const install: ServerEvent[] = [{ type: "discord" }, { type: "owner", id }, { type: "accounts" }, { type: "activity" }, { type: "minecraftName", name: "Mossfox" }];
  expect(await told(install)).toEqual([[{ type: "discord" }], install, []]);
});

test("an admin role on a server that is taken while the stream is open counts at once", async () => {
  const { as, hear, fill, parts } = await filled();
  const id = await fill.account("nora", { roles: { survival: "admin", creative: "helper" } });
  const adam = await as("adam");
  for (const role of ["moderator", null]) {
    parts.db.prepare("INSERT OR REPLACE INTO roles VALUES (?, 'survival', 'admin')").run(id);
    const { heard, over } = await hear("nora");
    const before = heard().length;
    expect((await adam.send("PATCH", `/api/accounts/${id}`, { servers: { survival: role } })).statusCode).toBe(204);
    await settle();
    expect([role, heard().slice(before), over()]).toEqual([role, ENDED, true]);
  }
  // Also without the end of the session: the right is read for each event.
  parts.db.prepare("INSERT OR REPLACE INTO roles VALUES (?, 'survival', 'admin')").run(id);
  const { heard, over } = await hear("nora");
  const events: ServerEvent[] = [{ type: "log", serverId: "survival", lines: [] }, { type: "discord" }];
  const told = async () => {
    const before = heard().length;
    parts.sessions.change(() => events.forEach((event) => parts.live.send(event)));
    await settle();
    return heard().slice(before);
  };
  expect(await told()).toEqual(events);
  parts.db.prepare("UPDATE roles SET role = 'helper' WHERE account = ?").run(id);
  expect([await told(), over()]).toEqual([[], false]);
});

test("someone who loses their rights while the stream opens gets only ended", async () => {
  const { app, as, ids } = await filled();
  let meanwhile = async () => {};
  app.addHook("preHandler", async (request) => {
    if (request.routeOptions.url === "/api/events") await meanwhile();
  });
  const [owner, admin] = [await as("olivia"), await as("adam")];
  meanwhile = async () => void (await owner.send("PATCH", `/api/accounts/${ids.adam}`, { admin: false, servers: {} }));
  const { text, over } = await admin.listen();
  await settle();
  expect([text(), over()]).toEqual(['data: {"type":"ended"}\n\n', true]);
});

test("one account has 50 streams, one more closes its oldest and nobody else's", async () => {
  const { as, hear } = await filled();
  const other = await hear("mira");
  const page = await as("jonas");
  const streams = [];
  for (let i = 0; i < MAX_STREAMS + 10; i++) streams.push(await page.listen());
  await settle();
  expect(streams.map(({ over }) => over())).toEqual([...Array(10).fill(true), ...Array(MAX_STREAMS).fill(false)]);
  expect([streams[0].heard().at(-1), other.over()]).toEqual([{ type: "ready" }, false]);
});

test("a comment every 20 s keeps the connection open", async () => {
  const { hear } = await filled();
  const { text } = await hear("jonas");
  const start = text();
  await later(19_999);
  expect(text()).toBe(start);
  await later(40_001);
  expect(text()).toBe(`${start}${":\n\n".repeat(3)}`);
});

/** The app on a port of its own, and a way to open a stream there that nobody has to read. */
async function listening() {
  const all = await filled();
  await all.app.listen({ port: 0, host: "127.0.0.1" });
  onTestFinished(() => all.app.close());
  const { port } = all.app.server.address() as AddressInfo;
  const open = async (name: string) => {
    const page = await all.as(name);
    const cookie = [...page.cookies].map((pair) => pair.join("=")).join("; ");
    return new Promise<IncomingMessage>((resolve, reject) => get({ port, host: "127.0.0.1", path: "/api/events", headers: { cookie } }, resolve).on("error", reject));
  };
  return { ...all, port, openAt: open };
}

test("one that never reads is cut once too much waits, and the others go on", async () => {
  const { openAt, parts, fill } = await listening();
  // So much that it fits into no buffer on the way.
  for (let i = 0; i < 20; i++) fill.server(`${i}-${"x".repeat(MAX_WAITING / 2)}`);
  const lazy = await openAt("adam");
  const cut = new Promise((resolve) => lazy.on("error", resolve).once("close", resolve));
  const reader = await openAt("olivia");
  let read = 0;
  reader.on("data", (part: Buffer) => (read += part.length));
  await expect.poll(() => read, { timeout: 5000 }).toBeGreaterThan(20 * MAX_WAITING);
  const before = read;
  parts.db.exec("UPDATE accounts SET admin = 1; UPDATE owner SET account = (SELECT id FROM accounts WHERE name = 'adam')");
  await later();
  lazy.resume();
  await cut;
  expect([lazy.complete, reader.destroyed]).toEqual([false, false]);
  await expect.poll(() => read).toBeGreaterThan(before);
}, 20_000);

test("one that never reads does not keep its connection after its end", async () => {
  const { app, openAt, parts, fill } = await listening();
  for (let i = 0; i < 20; i++) fill.server(`${i}-${"x".repeat(MAX_WAITING / 2)}`);
  const lazy = await openAt("adam");
  const sockets = () => new Promise((resolve) => app.server.getConnections((_, count) => resolve(count)));
  expect(await sockets()).toBe(1);
  parts.sessions.change(({ end }) => end({ account: parts.db.prepare<[], string>("SELECT id FROM accounts WHERE name = 'adam'").pluck().get()! }));
  await expect.poll(sockets, { timeout: 3000 }).toBe(0);
  expect(lazy.complete).toBe(false);
}, 20_000);

test("a stream that nobody can hear any more is no use of its session", async () => {
  const { as, port, parts, time } = await listening();
  const [page, other] = [await as("jonas"), await as("mira")];
  const usedAt = () => parts.db.prepare("SELECT DISTINCT usedAt FROM sessions").pluck().all();
  const start = time.now;
  // Several calls at once on one connection: Node tells only the first answer that it is gone.
  const socket = connect(port, "127.0.0.1").on("error", () => {});
  const cookie = [...page.cookies].map((pair) => pair.join("=")).join("; ");
  socket.write(`GET /api/events HTTP/1.1\r\nHost: localhost:8080\r\nCookie: ${cookie}\r\n\r\n`.repeat(3));
  await new Promise((resolve) => socket.once("data", resolve));
  await settle();
  socket.destroy();
  // One that failed while it opened.
  parts.db.exec("ALTER TABLE servers RENAME COLUMN memory TO gone");
  expect((await other.send("GET", "/api/events")).statusCode).toBe(500);
  parts.db.exec("ALTER TABLE servers RENAME COLUMN gone TO memory");
  await settle();
  time.now += 120_000;
  await later();
  expect(usedAt()).toEqual([start]);
});

test("a look that fails ends nothing, and Specula goes on", async () => {
  const { hear, parts } = await filled();
  const { over } = await hear("olivia");
  const warned = new Promise<Error>((resolve) => process.once("warning", resolve));
  parts.db.exec("ALTER TABLE owner RENAME TO gone");
  await later();
  expect((await warned).message).toContain("no such table");
  parts.db.exec("ALTER TABLE gone RENAME TO owner");
  await later();
  expect(over()).toBe(false);
});

test("the app closes at once although streams are open, and after that none opens", async () => {
  const { app, openAt, parts } = await listening();
  const reader = await openAt("olivia");
  const ended = new Promise((resolve) => reader.resume().once("end", resolve));
  const asked = performance.now();
  await app.close();
  await ended;
  expect(performance.now() - asked).toBeLessThan(2000);
  const none: unknown[] = [];
  for await (const part of parts.live.open(null)) none.push(part);
  expect(none).toEqual([]);
});
