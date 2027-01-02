import { afterEach, beforeEach, expect, onTestFinished, test, vi } from "vitest";
import type { Wanted } from "../../../shared/bot.ts";
import { DEFAULT_JOIN_PAGE } from "../../../shared/joinPage.ts";
import { DEFAULT_SERVER_DISCORD } from "../../../shared/serverDiscord.ts";
import { forgetServer } from "../forgetServer.ts";
import { CLEAR, LINK_LASTS } from "../joinLinks.ts";
import { filled as withGame, FOX, fox, lena, TOM, tom, uuid } from "../testGame.ts";
import { BOT_SECRET } from "../testParts.ts";
import type { Bot } from "./bot.ts";
import { planOf, savePlan, type Plan } from "../maintenance.ts";
import { buildDoor } from "./door.ts";
import { A_FEW, keepAccepted, MESSAGE_LASTS, messagesNow } from "./messages.ts";

const NOW = 1_800_000_000_000;
const HOUR = 3_600_000;
const id = (n: number) => String(n).padStart(18, "1");
const [ONE, TWO] = [10, 20].map(id);
const DONE = [204, ""];

beforeEach(() => void vi.useFakeTimers({ toFake: ["Date"], now: NOW }));
afterEach(() => void vi.useRealTimers());

/** The game of testGame.ts, and survival and creative in the Discord server ONE. */
async function filled() {
  const all = await withGame();
  const { db, parts } = all;
  parts.config.botSecret = BOT_SECRET;
  const door = buildDoor(parts)!;
  onTestFinished(() => door.close());
  const set = (server: string, section: string, value: object) => db.prepare("INSERT OR REPLACE INTO settings VALUES (?, ?, ?)").run(server, section, JSON.stringify(value));
  const tie = (server: string, value: object = {}) => set(server, "discord", { ...DEFAULT_SERVER_DISCORD, guild: ONE, ...value });
  tie("survival");
  tie("creative");
  const messages = () => messagesNow(db, Date.now());
  return {
    ...all, door, set, tie, messages,
    wait: (waitHours: number) => set("survival", "join", { ...DEFAULT_JOIN_PAGE, waitHours }),
    /** An open request. Without a person it is from a link of the team. */
    ask: ({ uuid, name }: typeof fox, person: number | null, language = "en", server = "survival") =>
      String(db.prepare("INSERT INTO joinRequests (server, uuid, name, discordId, discordName, language, at) VALUES (?, ?, ?, ?, ?, ?, ?)").run(server, uuid, name, person && id(person), person && "someone", language, Date.now()).lastInsertRowid),
    /** What goes out, short. */
    short: () => messages().map(({ discordId, accepted, player, server }) => `${Number(discordId.slice(-2)) % 10} ${accepted ? "in" : "declined"} ${player} ${server}`),
    stored: () => db.prepare("SELECT count(*) FROM playerMessages").pluck().get(),
    answer: async (who: string, request: string, accept: boolean, server = "survival") => (await all.as(who)).call("POST", `/api/servers/${server}/requests/${request}`, { accept }),
    told: async (payload: unknown, headers: object = {}) => {
      const { statusCode, body } = await door.inject({ method: "PUT", url: "/told", headers: { authorization: `Bearer ${BOT_SECRET}`, "content-type": "application/json", ...headers }, payload: JSON.stringify(payload) });
      return [statusCode, body && JSON.parse(body).error];
    },
    past: (ms: number) => void vi.setSystemTime(Date.now() + ms),
  };
}

test("accepting one tells everyone in Discord who asked for that player, in their language, and nobody from a link of the team", async () => {
  const { ask, answer, messages, start } = await filled();
  await start();
  const first = ask(fox, 1, "de");
  ask({ ...fox, name: "OldFox" }, 2);
  ask(fox, null);
  ask(tom, 3);
  ask(fox, 4, "en", "creative");
  expect(await answer("jonas", first, true)).toEqual(DONE);
  const common = { server: "survival", player: "Mossfox", accepted: true, askAgain: null, maintenance: false };
  // The rows come in the order of the requests.
  expect(messages()).toEqual([{ ...common, id: 1, discordId: id(1), language: "de" }, { ...common, id: 2, discordId: id(2), language: "en" }]);
});

test("declining tells only that person, with the end of the wait as it was then, and null without one", async () => {
  const { ask, answer, messages, wait, db } = await filled();
  db.exec("UPDATE servers SET name = 'Sur_vi_val' WHERE id = 'survival'");
  const [first, second, third] = [ask(fox, 1, "de"), ask(fox, 2), ask(fox, null)];
  wait(3);
  expect(await answer("jonas", first, false)).toEqual(DONE);
  wait(0);
  expect([await answer("jonas", second, false), await answer("jonas", third, false)]).toEqual([DONE, DONE]);
  const common = { server: "Sur_vi_val", player: "Mossfox", accepted: false, maintenance: false };
  expect(messages()).toEqual([{ ...common, id: 1, discordId: id(1), language: "de", askAgain: NOW + 3 * HOUR }, { ...common, id: 2, discordId: id(2), language: "en", askAgain: null }]);
});

test("whoever comes onto the whitelist by hand, in the game or while being declined hears that they are in", async () => {
  const { as, ask, answer, put, parts, short, game, start, db } = await filled();
  const page = await as("mira");
  ask(fox, 1);
  ask(tom, 2);
  expect(await page.call("PUT", "/api/servers/survival/whitelist/Mossfox")).toEqual(DONE);
  expect(short()).toEqual(["1 in Mossfox survival"]);
  put([fox, { ...tom, name: "TomToday" }]);
  await parts.whitelist.look("survival");
  expect(short()).toEqual(["1 in Mossfox survival", "2 in TomToday survival"]);
  expect((await answer("jonas", ask(fox, 3), false))[0]).toBe(410);
  expect(short().at(-1)).toBe("3 in Mossfox survival");
  // A name a mod wrote never goes out.
  db.prepare("UPDATE whitelist SET name = '@everyone <x>' WHERE uuid = ?").run(FOX);
  expect(short()[0]).toBe("1 in Mossfox survival");
  await start();
  const request = ask(lena, 4);
  game.deaf = true;
  expect((await answer("jonas", request, true))[0]).toBe(503);
  expect(short()).toHaveLength(3);
});

test("who is accepted during maintenance hears that it comes first, as it is when the message goes out, unless they may join already", async () => {
  const { ask, answer, messages, set, db } = await filled();
  const plan = (changes: Partial<Plan>, server = "survival") => savePlan(db, server, { ...planOf(db, server), ...changes });
  const waits = () => messages().map(({ player, server, maintenance }) => `${player} ${server} ${maintenance}`);
  plan({ since: 4242, message: "A secret text", players: [{ uuid: TOM, name: "AnotherName" }], holds: true });
  for (const [n, player] of [fox, tom, lena].entries()) expect(await answer("jonas", ask(player, n + 1), true)).toEqual(DONE);
  await answer("adam", ask(fox, 4, "en", "creative"), true, "creative");
  await answer("jonas", ask({ uuid: uuid(7), name: "Waldkauz" }, 5), false);
  const others = ["Mossfox creative false", "Waldkauz survival false"];
  expect(waits()).toEqual(["Mossfox survival true", "TinkerTom survival false", "lena_baut survival true", ...others]);
  expect(JSON.stringify(messages())).not.toMatch(/secret|4242|AnotherName/);
  // An operator and an admin, and then the server lets neither in.
  db.prepare("INSERT INTO operators VALUES ('survival', ?, 'Mossfox')").run(FOX);
  db.prepare("UPDATE accounts SET minecraftName = 'lena_baut', minecraftUuid = ? WHERE name = 'adam'").run(lena.uuid);
  expect(waits().slice(0, 3)).toEqual(["Mossfox survival false", "TinkerTom survival false", "lena_baut survival false"]);
  set("survival", "maintenance", { operators: false, admins: false });
  expect(waits().slice(0, 3)).toEqual(["Mossfox survival true", "TinkerTom survival false", "lena_baut survival true"]);
  // Over, and its whitelist is not back in the file yet.
  plan({ since: null, players: [] });
  expect(waits().every((one) => one.endsWith("false"))).toBe(true);
  plan({ since: 4243 });
  expect(waits()).toEqual(["Mossfox survival true", "TinkerTom survival true", "lena_baut survival true", ...others]);
});

test("during maintenance many messages of one server read its lists once", async () => {
  const { ask, db, messages, set } = await filled();
  savePlan(db, "survival", { since: 1, message: "", players: [], holds: true });
  set("survival", "maintenance", { operators: true, admins: true });
  db.prepare("INSERT INTO whitelist (server, uuid, name) VALUES ('survival', ?, 'Mossfox')").run(FOX);
  for (let person = 1000; person < 1050; person++) ask(fox, person);
  keepAccepted(db, "survival", [FOX], Date.now());
  const asked = vi.spyOn(db, "prepare");
  expect(messages().filter(({ maintenance }) => maintenance)).toHaveLength(50);
  expect(asked.mock.calls.filter(([text]) => /FROM operators/.test(text))).toHaveLength(1);
});

test("only what is true goes out, once for a person and server", async () => {
  const { as, ask, answer, put, parts, short, messages, stored, told } = await filled();
  const page = await as("mira");
  await answer("mira", ask(fox, 1), true);
  expect(await page.call("DELETE", "/api/servers/survival/whitelist/Mossfox")).toEqual(DONE);
  expect(short()).toEqual([]);
  put([fox]);
  await parts.whitelist.look("survival");
  expect(short()).toEqual(["1 in Mossfox survival"]);
  // Another name of the same person, and then that one is put on the list after all.
  await answer("mira", ask(tom, 1), false);
  expect([short(), stored()]).toEqual([["1 declined TinkerTom survival"], 1]);
  const [{ id: old }] = messages();
  expect(await page.call("PUT", "/api/servers/survival/whitelist/TinkerTom")).toEqual(DONE);
  expect([short(), stored()]).toEqual([["1 in TinkerTom survival"], 1]);
  // The bot sent the old one in that moment.
  expect(await told({ id: old })).toEqual(DONE);
  expect(short()).toEqual(["1 in TinkerTom survival"]);
  // For another server it is another message.
  await answer("adam", ask(fox, 1, "en", "creative"), false, "creative");
  expect(short()).toEqual(["1 in TinkerTom survival", "1 declined Mossfox creative"]);
});

test("whoever asks again does not hear of the decline before any more, others do", async () => {
  const { ask, answer, short, wait, door, app, parts } = await filled();
  parts.config.publicUrl = "http://localhost:8080";
  wait(0);
  for (const person of [1, 2]) await answer("jonas", ask(fox, person), false);
  const link = (await door.inject({ method: "POST", url: "/link", headers: { authorization: `Bearer ${BOT_SECRET}` }, payload: { guild: ONE, server: "survival", discordId: id(1), discordName: "someone" } })).json();
  const sent = await app.inject({ method: "POST", url: new URL(link.address).pathname.replace("/join", "/api/join"), headers: { host: "localhost:8080", origin: "http://localhost:8080", "x-specula": "1" }, payload: { name: "TinkerTom", note: "" } });
  expect([sent.json(), short()]).toEqual(["sent", ["2 declined Mossfox survival"]]);
});

test("after 24 hours nothing goes out, also before it is deleted, and nothing from a time ahead of the clock", async () => {
  vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"], now: NOW });
  const { ask, answer, short, stored, past } = await filled();
  await answer("jonas", ask(fox, 1), false);
  past(MESSAGE_LASTS - 1);
  vi.advanceTimersByTime(0);
  expect([short().length, stored()]).toEqual([1, 1]);
  past(1);
  expect([short(), stored()]).toEqual([[], 1]);
  vi.advanceTimersByTime(CLEAR);
  expect(stored()).toBe(0);
  await answer("jonas", ask(fox, 1), false);
  past(-LINK_LASTS);
  expect([short(), stored()]).toEqual([[], 1]);
  vi.advanceTimersByTime(CLEAR);
  expect(stored()).toBe(0);
});

test("they go with the server, with /whitelist and with its Discord server, and no other setting takes them", async () => {
  const { as, ask, answer, tie, short, stored, parts, db } = await filled();
  const page = await as("adam");
  const save = async (discord: object) => (await page.call("PATCH", "/api/servers/survival/settings", { discord }))[0];
  const again = () => answer("jonas", ask(fox, 1), false);
  await answer("adam", ask(fox, 2, "en", "creative"), false, "creative");
  for (const change of [{ whitelist: false }, { guild: null }]) {
    tie("survival");
    await again();
    expect([await save({ status: false }), short()]).toEqual([200, ["2 declined Mossfox creative", "1 declined Mossfox survival"]]);
    expect([change, await save(change), stored()]).toEqual([change, 200, 1]);
  }
  // Answered only then: nothing is kept.
  for (const value of [{ whitelist: false }, { guild: null }]) {
    tie("survival", value);
    await again();
    await answer("jonas", ask(tom, 3), true);
    db.exec("DELETE FROM whitelist");
    expect([value, stored()]).toEqual([value, 1]);
  }
  tie("survival", { guild: TWO });
  await again();
  expect(stored()).toBe(2);
  parts.sessions.change(() => forgetServer(db, "survival", 7));
  expect([stored(), short()]).toEqual([1, ["2 declined Mossfox creative"]]);
});

test("ten messages that do not go out keep the next ones from nobody", async () => {
  const { as, ask, messages } = await filled();
  for (let person = 20; person < 32; person++) ask(fox, person);
  expect(await (await as("mira")).call("PUT", "/api/servers/survival/whitelist/Mossfox")).toEqual(DONE);
  expect(messages()).toHaveLength(12);
});

test("the bot gets a few at once, the oldest first, the next as soon as it told, and only it can tell", async () => {
  const { ask, db, parts, told, stored, app } = await filled();
  const { bot, sessions } = parts;
  sessions.change(() => bot.setToken("a.bot.token"));
  for (let person = 1000; person < 1001 + A_FEW; person++) ask(fox, person);
  const out = bot.open({ destroy() {}, writableEnded: false, req: { socket: { destroyed: false } } } as unknown as Parameters<Bot["open"]>[0]);
  if (typeof out === "string") throw new Error("No stream");
  onTestFinished(() => bot.close());
  let last = "";
  out.on("data", (text) => (last = String(text)));
  const ids = () => (JSON.parse(last) as Wanted).messages.map((one) => one.id);
  sessions.change(() => {
    db.prepare("INSERT INTO whitelist (server, uuid, name) VALUES ('survival', ?, 'Mossfox')").run(FOX);
    keepAccepted(db, "survival", [FOX], Date.now());
    bot.changed();
  });
  await expect.poll(() => ids()).toEqual(Array.from({ length: A_FEW }, (_, i) => i + 1));
  expect([await told({ id: 3 }), await told({ id: 3 }), await told({ id: 999 })]).toEqual([DONE, DONE, DONE]);
  expect(ids()).toEqual(Array.from({ length: A_FEW + 1 }, (_, i) => i + 1).filter((one) => one !== 3));
  const before = stored();
  for (const body of [{}, { id: "1" }, { id: 0 }, { id: 1.5 }, { id: null }, { id: 1, more: 1 }, [], null, { id: [1] }]) expect([body, await told(body)]).toEqual([body, [400, "invalid"]]);
  expect(await told({ id: 1 }, { authorization: "Bearer x" })).toEqual([401, "signedOut"]);
  const web = await app.inject({ method: "PUT", url: "/told", headers: { "x-specula": "1", authorization: `Bearer ${BOT_SECRET}` }, payload: { id: 1 } });
  expect([web.statusCode >= 400, stored()]).toEqual([true, before]);
});
