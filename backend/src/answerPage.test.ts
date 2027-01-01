import { expect, test } from "vitest";
import { DEFAULT_JOIN_PAGE } from "../../shared/joinPage.ts";
import { filled as withGame, FOX, fox, lena, TOM, tom } from "./testGame.ts";

const DONE = [204, ""];
const LINKS = "/api/servers/survival/links";
const PLAN = { name: "", lasts: null, uses: null, direct: false, note: "off" };
const IN = { status: "accepted", player: "Mossfox", address: "localhost:25570", maintenance: false };
const WAITING = { status: "waiting", player: "Mossfox" };
const DECLINED = { status: "declined", player: "Mossfox" };

/** The app with a game, adam signed in and a link of his that anyone can use. */
async function filled() {
  const all = await withGame();
  const { db, parts, open } = all;
  parts.config.publicUrl = "http://localhost:8080";
  const adam = await all.as("adam");
  const [, { address }] = (await adam.call("POST", LINKS, PLAN)) as [number, { address: string }];
  const token = address.split("/join/")[1];
  const asks = () => db.prepare("SELECT id FROM joinRequests ORDER BY id").pluck().all().map(String);
  /** Sends the form of the link. id is its request, page what its answer page shows now. */
  const send = async (name = "Mossfox") => {
    const [status, said] = (await open().call("POST", `/api/join/${token}`, { name, note: "" })) as [number, { answer: string }];
    expect([status, said]).toEqual([200, { answer: expect.stringMatching(/^[\w-]{43}$/) }]);
    return { id: asks().at(-1)!, page: async () => (await open().call("GET", `/api/join/answer/${said.answer}`))[1] as unknown };
  };
  return {
    ...all, adam, asks, send,
    /** One from Discord, which has no page. */
    discord: ({ uuid, name }: typeof fox, person: number) => String(db.prepare("INSERT INTO joinRequests (server, uuid, name, discordId, discordName, at) VALUES ('survival', ?, ?, ?, ?, 0)").run(uuid, name, String(person), `person${person}`).lastInsertRowid),
    answer: (id: string, accept: boolean) => adam.call("POST", `/api/servers/survival/requests/${id}`, { accept }),
    allow: (name = "Mossfox") => adam.call("PUT", `/api/servers/survival/whitelist/${name}`),
    /** What is kept for the answer pages. */
    kept: () => db.prepare("SELECT request, accepted FROM joinAnswers ORDER BY request").raw().all(),
  };
}

test("accepting one request tells every answer page of that player that they are in, and no other", async () => {
  const { start, send, discord, answer, asks, kept } = await filled();
  await start();
  const [first, second] = [await send(), await send()];
  const byDiscord = discord(fox, 1);
  const other = await send("TinkerTom");
  for (const { page } of [first, second]) expect(await page()).toMatchObject(WAITING);
  expect(await answer(first.id, true)).toEqual(DONE);
  for (const { page } of [first, second]) expect(await page()).toMatchObject(IN);
  expect([await other.page(), asks()]).toEqual([expect.objectContaining({ status: "waiting", player: "TinkerTom" }), [other.id]]);
  // One from Discord closes the one of a link just the same.
  expect([await answer(discord(tom, 2), true), await other.page(), asks()]).toEqual([DONE, expect.objectContaining({ ...IN, player: "TinkerTom" }), []]);
  expect(kept()).toEqual([[Number(first.id), 1], [Number(second.id), 1], [Number(other.id), 1]]);
  expect(byDiscord).not.toBe(other.id);
});

test("declining tells only the page of that request, and nothing later changes what it says", async () => {
  const { send, discord, answer, allow, asks, kept } = await filled();
  const [first, second] = [await send(), await send()];
  expect(await answer(first.id, false)).toEqual(DONE);
  expect([await first.page(), await second.page()]).toMatchObject([DECLINED, WAITING]);
  expect(await answer(discord(fox, 1), false)).toEqual(DONE);
  expect([asks(), kept().length]).toEqual([[second.id], 2]);
  expect(await allow()).toEqual(DONE);
  expect([await first.page(), await second.page()]).toMatchObject([DECLINED, IN]);
  expect(JSON.stringify(await first.page())).not.toContain("localhost");
});

test("the page hears it too when the name comes onto the whitelist by hand or in the game", async () => {
  const { start, send, discord, allow, put, parts, asks } = await filled();
  const byHand = await send();
  discord(fox, 1);
  expect([await allow(), await byHand.page(), asks()]).toEqual([DONE, expect.objectContaining(IN), []]);
  await start();
  const inGame = await send("TinkerTom");
  discord(tom, 2);
  const other = await send("lena_baut");
  put([fox, tom]);
  await parts.whitelist.look("survival");
  expect([await inGame.page(), await other.page(), asks()]).toMatchObject([{ status: "accepted", player: "TinkerTom" }, { status: "waiting", player: "lena_baut" }, [other.id]]);
});

test("whoever is on the list already is in, by declining and by adding them: as after an end of Specula in the middle of an accept", async () => {
  for (const how of ["decline", "allow"] as const) {
    const { db, put, send, discord, answer, allow, asks } = await filled();
    const [first, second] = [await send(), await send()];
    discord(fox, 1);
    db.prepare("INSERT INTO whitelist (server, uuid, name) VALUES ('survival', ?, 'Mossfox')").run(FOX);
    put([fox]);
    expect([how, await (how === "allow" ? allow() : answer(first.id, false))]).toEqual([how, how === "allow" ? DONE : [410, { error: "gone" }]]);
    expect([asks(), await first.page(), await second.page()]).toMatchObject([[], IN, IN]);
  }
});

test("when the whitelist does not change the request stays open and the page keeps waiting", async () => {
  const { start, send, discord, answer, allow, game, db, rcon, asks, kept } = await filled();
  await start();
  const { id, page } = await send();
  const byDiscord = discord(fox, 1);
  const tryAll = async (error: string) => {
    for (const work of [() => answer(id, true), () => answer(byDiscord, true), () => allow()]) expect([error, await work()]).toEqual([error, [503, { error }]]);
    expect([error, asks(), await page(), kept()]).toEqual([error, [id, byDiscord], expect.objectContaining(WAITING), [[Number(id), null]]]);
  };
  game.deaf = true;
  await tryAll("notTaken");
  game.deaf = false;
  db.exec("UPDATE servers SET state = 'stopping' WHERE id = 'survival'");
  await tryAll("busy");
  db.exec("UPDATE servers SET state = 'online' WHERE id = 'survival'");
  await rcon.close();
  await expect.poll(async () => (await answer(id, true))[1]).toEqual({ error: "noLine" });
  await tryAll("noLine");
});

test("an answer that cannot be written changes neither the request nor its page", async () => {
  const { send, answer, allow, db, asks, kept } = await filled();
  const { id, page } = await send();
  db.exec("CREATE TRIGGER full BEFORE INSERT ON activity BEGIN SELECT RAISE(ABORT, 'the disk is full'); END");
  for (const work of [() => answer(id, true), () => answer(id, false), () => allow()]) {
    expect((await work())[0]).toBe(500);
    expect([asks(), await page(), kept()]).toEqual([[id], expect.objectContaining(WAITING), [[Number(id), null]]]);
  }
  db.exec("DROP TRIGGER full");
  expect([await answer(id, true), await page()]).toEqual([DONE, expect.objectContaining(IN)]);
});

test("taken off the whitelist the page gives no address any more, whoever has the name then, and a new name of the player does", async () => {
  const { start, send, answer, adam, allow, put, parts } = await filled();
  const { id, page } = await send();
  await answer(id, true);
  expect(await page()).toMatchObject(IN);
  expect([await adam.call("DELETE", "/api/servers/survival/whitelist/Mossfox"), await page()]).toEqual([DONE, null]);
  expect([await allow(), await page()]).toEqual([DONE, expect.objectContaining(IN)]);
  await start();
  const now = async (...entries: (typeof fox)[]) => (put(entries), await parts.whitelist.look("survival"), page());
  expect(await now({ uuid: TOM, name: "Mossfox" }, lena)).toBeNull();
  expect(await now({ uuid: FOX, name: "FoxToday" })).toMatchObject(IN);
});

test("each role gets the links it got before, when a page opens and with every event", async () => {
  const { adam, as, fill, db, open } = await filled();
  await fill.account("nora", { roles: { survival: "admin" } });
  await fill.account("finn", { roles: { creative: "moderator" } });
  await fill.account("kim");
  const row = { id: expect.any(String), name: "", by: "adam", at: expect.any(Number), until: null, uses: null, used: 0, direct: false, note: "off" };
  const pages = new Map<string, () => unknown[]>();
  for (const name of ["olivia", "adam", "nora", "mira", "jonas", "finn", "kim"]) {
    const page = open();
    await page.signIn(name);
    const stream = await page.listen();
    pages.set(name, () => stream.heard().flatMap((event) => (event.type === "server" && event.server.id === "survival" ? [event.server.links] : [])));
  }
  const said = () => Object.fromEntries([...pages].map(([name, heard]) => [name, heard().at(-1)]));
  const counts = () => [...pages.values()].map((heard) => heard().length);
  const rows = (links: unknown) => ({ olivia: links, adam: links, nora: links, mira: links, jonas: [], finn: undefined, kim: undefined });
  expect(said()).toEqual(rows([row]));
  // An event about something else.
  expect(await adam.call("POST", "/api/servers/survival/commands", { name: "Day", command: "time set day" })).toEqual(DONE);
  await expect.poll(counts).toEqual([2, 2, 2, 2, 2, 0, 0]);
  expect(said()).toEqual(rows([row]));
  // Their state is written by another part, which tells it by itself.
  await (await as("adam")).call("PUT", "/api/servers/survival/whitelist/lena_baut");
  await expect.poll(counts).toEqual([3, 3, 3, 3, 3, 0, 0]);
  expect(said()).toEqual(rows([row]));
  db.prepare("INSERT OR REPLACE INTO settings VALUES ('survival', 'join', ?)").run(JSON.stringify({ ...DEFAULT_JOIN_PAGE, links: false }));
  await adam.call("DELETE", "/api/servers/survival/whitelist/lena_baut");
  await expect.poll(counts).toEqual([4, 4, 4, 4, 4, 0, 0]);
  expect(said()).toEqual(rows(null));
});
