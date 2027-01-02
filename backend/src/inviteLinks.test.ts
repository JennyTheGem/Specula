import { join } from "node:path";
import { setImmediate } from "node:timers/promises";
import { afterEach, beforeEach, expect, onTestFinished, test, vi } from "vitest";
import type { LinkPlan } from "../../shared/joinLinks.ts";
import { DEFAULT_JOIN_PAGE } from "../../shared/joinPage.ts";
import { MAX_REQUESTS } from "../../shared/joinRequests.ts";
import type { Server } from "../../shared/server.ts";
import { DEFAULT_SERVER_DISCORD } from "../../shared/serverDiscord.ts";
import { buildApp } from "./app.ts";
import { ADDRESS_NAMES, LINK_NAMES } from "./auth/limits.ts";
import { openDb } from "./db.ts";
import { forgetServer } from "./forgetServer.ts";
import { CLEAR, makeLink } from "./joinLinks.ts";
import { setAnswer, takeRequest } from "./joinRequests.ts";
import { LOOKUPS } from "./mojang.ts";
import { OutsideError } from "./outside.ts";
import { browser, filledApp, PASSWORD, putOnList } from "./testAccounts.ts";
import { testFolder, testParts } from "./testParts.ts";

/** Maintenance, which the database does not have yet. */
let known: Partial<Server> = {};
vi.mock("./servers.ts", async (original) => {
  const real = await original<typeof import("./servers.ts")>();
  return { ...real, serverNow: (...args: Parameters<typeof real.serverNow>) => ({ ...real.serverNow(...args), ...known }) };
});
beforeEach(() => void (known = {}));
afterEach(() => void vi.useRealTimers());

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const LOCAL = "http://localhost:8080";
const USUAL: LinkPlan = { name: "", lasts: 7 * DAY, uses: 1, direct: false, note: "optional" };
const FOREVER = { ...USUAL, lasts: null, uses: null };
const LINKS = "/api/servers/survival/links";
const EXPIRED = [200, { status: "expired" }];
const SENT = { answer: expect.stringMatching(/^[\w-]{43}$/) };
/** Everyone has this one at the Mojang here. */
const MOJANGS = "00000000-0000-4000-8000-0000000000af";

/** The filled app with adam and mira signed in, and a Mojang where every name belongs to someone. lookup runs before it answers. */
async function filled(given: Parameters<typeof filledApp>[0] = {}) {
  let now = 1_800_000_000_000;
  let steady = 0;
  const mojang = { lookup: (_: string): Promise<unknown> => Promise.resolve(), asked: 0 };
  const all = await filledApp({
    clock: () => now,
    steady: () => steady,
    async outside(address) {
      const name = address.split("/").at(-1)!;
      mojang.asked++;
      await mojang.lookup(name);
      return name === "Nobody" ? null : Buffer.from(JSON.stringify({ id: "000000000000400080000000000000af", name }));
    },
    ...given,
  });
  const { app, parts, ids } = all;
  const { db } = parts;
  onTestFinished(() => app.close());
  const page = async (name: string) => {
    const one = all.open();
    await one.signIn(name);
    return one;
  };
  const [adam, mira] = [await page("adam"), await page("mira")];
  const make = async (plan: Partial<LinkPlan> = {}, by = adam, server = "survival") => {
    const [status, made] = (await by.call("POST", `/api/servers/${server}/links`, { ...USUAL, ...plan })) as [number, { id: string; address: string }];
    expect([status, made]).toEqual([200, { id: expect.any(String), address: expect.stringMatching(/^http:\/\/localhost:8080\/join\/[\w-]{43}$/) }]);
    return { ...made, token: made.address.split("/join/")[1] };
  };
  // Everyone comes from a place of their own, so only one test meets the limit of an address.
  let places = 0;
  const stranger = async (method: "GET" | "POST", url: string, payload?: object, from = `198.18.${++places >> 8}.${places & 255}`) => {
    const { statusCode, body, headers } = await app.inject({ method, url, remoteAddress: from, headers: { host: "localhost:8080", origin: LOCAL, "x-specula": "1" }, payload });
    return { answer: [statusCode, JSON.parse(body)] as [number, never], headers };
  };
  const look = async (token: string) => (await stranger("GET", `/api/join/${encodeURIComponent(token)}`)).answer;
  const ask = async (token: string, name = "Wandervogel", note = "", from?: string) => {
    const [, said] = (await stranger("POST", `/api/join/${encodeURIComponent(token)}`, { name, note }, from)).answer as [number, { error?: string }];
    return said.error ?? said;
  };
  const answer = async (token: string) => (await stranger("GET", `/api/join/answer/${encodeURIComponent(token)}`)).answer[1];
  const sent = async (token: string, name?: string) => {
    const said = (await ask(token, name)) as { answer: string };
    expect(said).toEqual(SENT);
    return () => answer(said.answer);
  };
  const live = async (by: typeof adam, server = "survival") => {
    const stream = await by.listen();
    const servers = async () => (await setImmediate(), stream.heard()).flatMap((event) => (event.type === "server" && event.server.id === server ? [event.server] : []));
    return { text: stream.text, links: async () => (await servers()).at(-1)?.links };
  };
  return {
    ...all, db, mojang, page, adam, mira, make, stranger, look, ask, answer, sent, live, ids,
    links: async (server = "survival") => (await live(adam, server)).links(),
    rows: () => db.prepare("SELECT (SELECT name FROM accounts WHERE id = maker) FROM joinLinks WHERE maker IS NOT NULL ORDER BY rowid").pluck().all(),
    requests: () => db.prepare("SELECT name, discordName, note FROM joinRequests ORDER BY id").raw().all(),
    kinds: () => db.prepare("SELECT kind FROM activity WHERE kind <> 'signIn' ORDER BY id").pluck().all(),
    set: (section: string, value: object, server = "survival") => db.prepare("INSERT OR REPLACE INTO settings VALUES (?, ?, ?)").run(server, section, JSON.stringify(value)),
    change: async (id: string, changes: object) => expect((await adam.call("PATCH", `/api/accounts/${id}`, changes))[0]).toBe(204),
    crowd: (count: number) => {
      for (let i = 0; i < count; i++) db.prepare("INSERT INTO joinRequests (server, uuid, name, at) VALUES ('survival', 'u', 'Someone', ?)").run(now);
    },
    list: (name: string) => db.prepare("INSERT OR REPLACE INTO whitelist VALUES ('survival', ?, ?)").run(MOJANGS, name),
    /** An answer past the dashboard. */
    settle: (name: string, accepted: boolean) =>
      parts.sessions.change(() => {
        const id = String(db.prepare("SELECT id FROM joinRequests WHERE name = ?").pluck().get(name));
        expect(takeRequest(db, "survival", id)?.name).toBe(name);
        setAnswer(db, id, accepted);
      }),
    past: (ms: number) => {
      now += ms;
      steady += ms;
    },
    now: () => now,
  };
}

test("a link makes a request, tells its address once, and only the hash of both tokens is stored", async () => {
  const { make, look, ask, adam, live, db, now, requests, kinds, stranger } = await filled();
  const { text, links } = await live(adam);
  const { id, token } = await make({ uses: 2, name: "Forum" });
  const row = { id, name: "Forum", by: "adam", at: now(), until: now() + 7 * DAY, uses: 2, used: 0, direct: false, note: "optional" };
  expect(await links()).toEqual([row]);
  const { links: _, waitHours: __, ...page } = DEFAULT_JOIN_PAGE;
  expect(await look(token)).toEqual([200, { status: "open", server: "survival", accent: null, icon: null, discord: null, player: null, direct: false, expiresIn: null, page }]);
  const said = (await ask(token, "Wandervogel", " Hi\n")) as { answer: string };
  expect(said).toEqual(SENT);
  expect(requests()).toEqual([["Wandervogel", null, "Hi"]]);
  expect(await links()).toEqual([{ ...row, used: 1 }]);
  for (const secret of [token, said.answer]) expect([db.serialize().includes(secret), text().includes(secret)]).toEqual([false, false]);
  expect(kinds()).toEqual(["linkMade"]);
  expect(db.prepare("SELECT name, server, details FROM activity WHERE kind = 'linkMade'").raw().get()).toEqual(["adam", "survival", JSON.stringify({ direct: false, uses: 2, lasts: 7 * DAY })]);
  for (const url of [`/api/join/${token}`, `/api/join/answer/${said.answer}`, "/api/join/answer/x"]) {
    const { headers } = await stranger("GET", url);
    expect([headers["cache-control"], headers["referrer-policy"], headers["set-cookie"]]).toEqual(["no-store", "no-referrer", undefined]);
  }
});

test("the address is the public one when there is one", async () => {
  const all = await filledApp({ config: { publicUrl: "https://specula.example.org" } });
  onTestFinished(() => all.app.close());
  const headers = { host: "specula.example.org", origin: "https://specula.example.org", "x-specula": "1" };
  const { cookies } = await all.app.inject({ method: "POST", url: "/api/session", headers, payload: { name: "mira", password: PASSWORD } });
  const made = await all.app.inject({ method: "POST", url: LINKS, headers: { ...headers, cookie: cookies.map(({ name, value }) => `${name}=${value}`).join("; ") }, payload: USUAL });
  expect(made.json().address).toMatch(/^https:\/\/specula\.example\.org\/join\/[\w-]{43}$/);
});

test("every value of a link is checked, one that lets in at once is refused, and 20 can be open for each server", async () => {
  const { adam, make, links, kinds, rows } = await filled();
  const wrong: object[] = [{ lasts: 5 }, { lasts: "3600000" }, { lasts: 0, uses: null }, { lasts: null }, { lasts: null, uses: 50 }, { lasts: undefined }, { lasts: [HOUR] }, { lasts: 1.5 }, { uses: 0 }, { uses: 51 }, { uses: 1.5 }, { uses: "3" }, { uses: undefined }, { uses: -1 }, { uses: false }, { uses: [2] }, { direct: 1 }, { direct: undefined }, { direct: null }, { direct: true }, { direct: true, note: "off" }, { note: "" }, { note: true }, { note: null }, { note: undefined }, { note: ["off"] }, { note: "Required" }, { extra: 1 }, { id: "mine" }, ...["n".repeat(41), "two\nlines", "a\u0007b", "\u200b\u2060", "\ud800", "\u202eForum", " ", "Forum ", 5, null, undefined, ["Forum"]].map((name) => ({ name }))];
  for (const one of wrong) expect([one, await adam.call("POST", LINKS, { ...USUAL, ...one })]).toEqual([one, [400, { error: "invalid" }]]);
  for (const body of ["", "[]", "null", "{"]) expect([body, (await adam.call("POST", LINKS, body))[0]]).toEqual([body, 400]);
  expect([rows(), kinds()]).toEqual([[], []]);
  const all = [];
  for (const lasts of [HOUR, DAY, 7 * DAY, 30 * DAY]) for (const uses of [50, null]) all.push(await make({ lasts, uses }));
  while (all.length < 19) all.push(await make(FOREVER));
  const both = await Promise.all([USUAL, FOREVER].map((plan) => adam.call("POST", LINKS, plan)));
  expect(both.map(([status]) => status).sort()).toEqual([200, 409]);
  expect(both.find(([status]) => status === 409)).toEqual([409, { error: "full" }]);
  expect(await links()).toHaveLength(20);
  await make({}, adam, "creative");
  expect(await adam.call("DELETE", `${LINKS}/${all[0].id}`)).toEqual([204, ""]);
  await make();
});

test("one that is used up or over makes room for a new one", async () => {
  const { adam, make, ask, past } = await filled();
  const first = await make();
  await make({ lasts: HOUR });
  for (let i = 0; i < 18; i++) await make(FOREVER);
  expect((await adam.call("POST", LINKS, USUAL))[0]).toBe(409);
  await ask(first.token);
  await make(FOREVER);
  expect((await adam.call("POST", LINKS, USUAL))[0]).toBe(409);
  past(HOUR);
  await make();
});

test("the name of a link is for the team: never on a page of a player, in the log or for a helper", async () => {
  const { adam, mira, make, look, ask, answer, live, page, db } = await filled();
  const [theirs, helper] = [await live(mira), await live(await page("jonas"))];
  const { id, token } = await make({ name: "Forum <b>\u05d0</b> \ud83c\udf32" });
  const seen = [await look(token), await ask(token), helper.text()];
  seen.push(await answer((seen[1] as { answer: string }).answer));
  expect((await theirs.links())!.length).toBe(0);
  await adam.call("DELETE", `${LINKS}/${id}`);
  seen.push(db.prepare("SELECT * FROM activity").all() as never, (await live(await page("jonas"))).text());
  expect(theirs.text()).toContain("Forum");
  expect(seen[3]).toMatchObject({ status: "waiting", player: "Wandervogel" });
  expect(JSON.stringify(seen)).not.toContain("Forum");
  expect(helper.text()).toContain("Wandervogel");
  expect(await helper.links()).toEqual([]);
});

test("one without a limit lets 60 players ask on an evening, and no player can tell it from another", async () => {
  const { make, look, ask, past, links, db, parts } = await filled();
  const [any, usual] = [await make({ lasts: DAY, uses: null }), await make()];
  expect(await look(any.token)).toEqual(await look(usual.token));
  for (let i = 0; i < 60; i++) {
    if (i % LOOKUPS === 0) past(60_000);
    expect([i, await ask(any.token, `Vogel_${i}`)]).toEqual([i, SENT]);
  }
  expect((await links())!.map(({ used }) => used)).toEqual([0, 60]);
  expect(parts.linkNames.waitOf(any.id)).toBe(0);
  expect(db.prepare("SELECT count(*) FROM joinAnswers").pluck().get()).toBe(60);
  past(DAY);
  expect([await look(any.token), await ask(any.token)]).toEqual([EXPIRED, "expired"]);
});

test("one without an end works after 31 days and with a clock that was set back, until someone ends it", async () => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  const { make, look, ask, past, mira } = await filled();
  const [forever, month] = [await make(FOREVER), await make({ lasts: 30 * DAY })];
  past(31 * DAY);
  vi.advanceTimersByTime(CLEAR);
  expect([await look(forever.token), await look(month.token)]).toEqual([[200, expect.objectContaining({ status: "open" })], EXPIRED]);
  past(-60 * DAY);
  vi.advanceTimersByTime(CLEAR);
  expect(await ask(forever.token)).toEqual(SENT);
  // Made before its session ended by the age it has now.
  await mira.signIn("mira");
  expect((await mira.call("DELETE", `${LINKS}/${forever.id}`))[0]).toBe(204);
  expect([await look(forever.token), await ask(forever.token)]).toEqual([EXPIRED, "expired"]);
});

test("a ban wins, and a refused, listed, wrong or unknown name uses nothing up", async () => {
  const { make, ask, links, requests, mojang, db } = await filled();
  const { token } = await make();
  putOnList(db, "bans", "Griefer");
  putOnList(db, "bans", "Birkenrinde", "2".repeat(36));
  putOnList(db, "whitelist", "mossfox");
  putOnList(db, "whitelist", "Birkenrinde", "2".repeat(36));
  for (const [name, said] of [["GRIEFER", "refused"], ["birkenrinde", "refused"], ["Mossfox", "listed"], ["@a", "invalid"], ["ab", "invalid"]]) expect([name, await ask(token, name)]).toEqual([name, said]);
  expect(mojang.asked).toBe(0);
  expect(await ask(token, "Nobody")).toBe("noSuchPlayer");
  expect([(await links())![0].used, requests()]).toEqual([0, []]);
  expect(await ask(token)).toEqual(SENT);
});

test("after the lookup only the id counts here too: a banned or listed player under a new name is found, and nobody else with an old one", async () => {
  const { make, ask, mojang, db, links } = await filled();
  const { token } = await make(FOREVER);
  mojang.lookup = async (name) => {
    // Between the two looks the lists get someone who had the name before.
    putOnList(db, "bans", name);
    putOnList(db, "whitelist", name);
  };
  expect(await ask(token)).toEqual(SENT);
  mojang.lookup = async () => {};
  putOnList(db, "whitelist", "OldName", MOJANGS);
  expect(await ask(token, "Zugvogel")).toBe("listed");
  putOnList(db, "bans", "OldName", MOJANGS);
  expect([await ask(token, "Zugvogel"), (await links())![0].used]).toEqual(["refused", 1]);
});

test("two sends for the last use make one, and what changes during the send counts", async () => {
  const all = await filled();
  const { make, ask, look, requests, mojang, adam, change, ids, mira, parts, db, set } = all;
  const last = await make();
  let waiting: (() => void)[] = [];
  mojang.lookup = () => new Promise((resolve) => waiting.push(() => resolve(undefined)));
  const go = async (count: number) => {
    await vi.waitFor(() => expect(waiting).toHaveLength(count));
    return () => (waiting.forEach((one) => one()), (waiting = []));
  };
  const both = Promise.all([ask(last.token), ask(last.token, "Zugvogel")]);
  (await go(2))();
  expect((await both).sort((a) => (typeof a === "string" ? 1 : -1))).toEqual([SENT, "used"]);
  expect([requests().length, await look(last.token)]).toEqual([1, [200, { status: "used" }]]);

  const cases: [said: string, during: (id: string) => unknown, by: typeof mira][] = [
    ["refused", () => putOnList(db, "bans", "OldName", MOJANGS), adam],
    ["listed", () => putOnList(db, "whitelist", "OldName", MOJANGS), adam],
    ["expired", (id) => adam.call("DELETE", `${LINKS}/${id}`), adam],
    ["expired", () => set("join", { ...DEFAULT_JOIN_PAGE, links: false }), adam],
    ["expired", () => change(ids.mira, { password: "a brand new password" }), mira],
    ["expired", () => change(ids.mira, { servers: { survival: "helper" } }), mira],
    ["expired", () => parts.sessions.change(() => forgetServer(db, "survival", 7)), adam],
  ];
  for (const [i, [said, during, by]] of cases.entries()) {
    db.exec("DELETE FROM bans; DELETE FROM whitelist");
    set("join", DEFAULT_JOIN_PAGE);
    db.prepare("UPDATE accounts SET ownPassword = 1").run();
    await mira.signIn("mira", i === 5 ? "a brand new password" : undefined);
    const { id, token } = await make({ uses: 5 }, by);
    const sent = ask(token, "Nachtvogel");
    const answer = await go(1);
    await during(id);
    answer();
    expect([i, await sent]).toEqual([i, said]);
  }
  expect(requests()).toHaveLength(0);
});

test("unknown, ended, over, of a server that is gone and odd tokens are one answer, on every route", async () => {
  const { make, look, ask, answer, adam, past, parts, kinds } = await filled();
  const [ended, short, mine] = [await make(), await make({ lasts: HOUR }), await make(FOREVER)];
  // The last one: someone else was faster.
  for (const id of [ended.id, ended.id, "constructor", "__proto__", mine.token]) expect(await adam.call("DELETE", `${LINKS}/${id}`)).toEqual([204, ""]);
  const elsewhere = await make({}, adam, "creative");
  // Not by the address of another server.
  await adam.call("DELETE", `${LINKS}/${elsewhere.id}`);
  expect((await look(elsewhere.token))[1]).toMatchObject({ status: "open" });
  expect(kinds()).toEqual(["linkMade", "linkMade", "linkMade", "linkEnded", "linkMade"]);
  past(HOUR);
  parts.sessions.change(() => forgetServer(parts.db, "creative", 7));
  for (const token of ["x", "nope", "__proto__", "constructor", " ", "'", "%", "%00", "\u0000", "..%2f", "answer", "\ud83c\udf32", "a".repeat(5000), `${mine.token}x`, mine.id, ended.token, short.token, elsewhere.token]) {
    expect([token, await look(token), await ask(token), await answer(token)]).toEqual([token, EXPIRED, "expired", null]);
  }
});

test("a link leaves every open page when it is ended, used up or over", async () => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  const { make, live, mira, adam, past, ask, db } = await filled();
  const { links } = await live(mira);
  const ids = async () => (await links())!.map(({ id }) => id);
  const [one, two, short, last] = [await make(), await make(), await make({ lasts: HOUR }), await make(FOREVER)];
  expect(await ids()).toEqual([last.id, short.id, two.id, one.id]);
  await ask(one.token);
  expect(await ids()).toEqual([last.id, short.id, two.id]);
  await adam.call("DELETE", `${LINKS}/${two.id}`);
  expect(await ids()).toEqual([last.id, short.id]);
  past(HOUR - 1);
  vi.advanceTimersByTime(CLEAR);
  expect(await ids()).toEqual([last.id, short.id]);
  past(1);
  vi.advanceTimersByTime(CLEAR);
  expect(await ids()).toEqual([last.id]);
  // The one that was used up says so until its time is over.
  expect(db.prepare("SELECT count(*) FROM joinLinks").pluck().get()).toBe(2);
});

test("it works without a bot and with /whitelist off, and another Discord server ends only the Discord links", async () => {
  const { make, ask, look, adam, parts, set, requests } = await filled();
  parts.config.publicUrl = LOCAL;
  set("discord", { ...DEFAULT_SERVER_DISCORD, guild: "1".repeat(18) });
  const { token } = await make({ uses: 3 });
  const person = () => makeLink(parts, { guild: "1".repeat(18), server: "survival", discordId: "2".repeat(18), discordName: "mo.ss" }).address.split("/join/")[1];
  const theirs = person();
  expect(await ask(theirs)).toBe("sent");
  const open = person();
  expect((await adam.call("PATCH", "/api/servers/survival/settings", { discord: { guild: null } }))[0]).toBe(200);
  expect([await look(open), await ask(token)]).toEqual([EXPIRED, SENT]);
  // Neither takes the place of the other.
  expect([await ask(token, "Zugvogel"), requests().length]).toEqual([SENT, 3]);
});

test("whoever loses the right loses their links there, for good, and every open page hears it", async () => {
  const { make, rows, ask, adam, mira, change, ids, live, kinds, look, db, page, fill } = await filled();
  await change(ids.mira, { servers: { creative: "moderator" } });
  await mira.signIn("mira");
  const theirs = await make({}, mira);
  const there = await make(FOREVER, mira, "creative");
  await make();
  const { links } = await live(adam);
  const before = kinds().length;
  // A role elsewhere, a higher one and making them admin takes nothing away.
  await change(ids.mira, { servers: { creative: "admin" } });
  await change(ids.mira, { servers: { survival: "admin" } });
  await change(ids.mira, { admin: true });
  await change(ids.mira, { admin: false });
  expect(rows()).toEqual(["mira", "mira", "adam"]);
  await change(ids.mira, { servers: { survival: "helper" } });
  expect([rows(), (await links())!.map(({ by }) => by), await ask(theirs.token)]).toEqual([["mira", "adam"], ["adam"], "expired"]);
  await change(ids.mira, { servers: { survival: "moderator" } });
  expect([rows(), await look(theirs.token), (await look(there.token))[1]]).toEqual([["mira", "adam"], EXPIRED, expect.objectContaining({ status: "open", server: "creative" })]);
  await change(ids.mira, { servers: { creative: null } });
  expect(rows()).toEqual(["adam"]);
  expect(new Set(kinds().slice(before))).toEqual(new Set(["accountChanged"]));

  // Someone who loses the admin flag, and someone who goes.
  const eva = await fill.account("eva", { admin: true });
  await make({}, await page("eva"), "creative");
  await change(eva, { admin: false });
  expect(rows()).toEqual(["adam"]);
  await mira.signIn("mira");
  const gone = await make({}, mira);
  expect((await links())!.length).toBe(2);
  expect((await adam.call("DELETE", `/api/accounts/${ids.mira}`))[0]).toBe(204);
  expect([rows(), (await links())!.length, await look(gone.token), kinds().at(-1)]).toEqual([["adam"], 1, EXPIRED, "accountRemoved"]);
  expect(db.prepare("SELECT count(*) FROM joinLinks").pluck().get()).toBe(1);
});

test("a password set by an admin ends all links of that account, the own new one none, and a change that fails neither", async () => {
  const { make, rows, mira, adam, change, ids, ask, db, links } = await filled();
  const theirs = await make(FOREVER, mira);
  await make();
  expect((await mira.call("POST", "/api/session/password", { account: mira.me(), current: PASSWORD, next: "a password of my own" }))[0]).toBe(200);
  expect(rows()).toEqual(["mira", "adam"]);
  db.exec("CREATE TRIGGER full BEFORE DELETE ON joinLinks BEGIN SELECT RAISE(ABORT, 'the disk is full'); END");
  expect((await adam.call("PATCH", `/api/accounts/${ids.mira}`, { password: "a brand new password" }))[0]).toBe(500);
  expect([rows(), db.prepare("SELECT ownPassword FROM accounts WHERE id = ?").pluck().get(ids.mira)]).toEqual([["mira", "adam"], 1]);
  db.exec("DROP TRIGGER full");
  await change(ids.mira, { password: "a brand new password" });
  expect([rows(), (await links())!.map(({ by }) => by), await ask(theirs.token)]).toEqual([["adam"], ["adam"], "expired"]);
});

test("a helper, someone without a role and nobody do nothing with links by hand", async () => {
  const { make, page, open, links, fill, live } = await filled();
  const { id } = await make();
  await fill.account("kim");
  for (const [who, server, status, error] of [["jonas", "survival", 403, "forbidden"], ["jonas", "creative", 404, "unknown"], ["mira", "creative", 404, "unknown"], ["kim", "survival", 404, "unknown"], ["", "survival", 401, "signedOut"]] as const) {
    const one = who ? await page(who) : open();
    for (const answer of [await one.call("POST", `/api/servers/${server}/links`, USUAL), await one.call("DELETE", `/api/servers/${server}/links/${id}`)]) expect([who, server, ...answer]).toEqual([who, server, status, { error }]);
  }
  expect(await links()).toHaveLength(1);
  expect(await (await live(await page("jonas"))).links()).toEqual([]);
  expect(await (await live(await page("kim"))).links()).toBeUndefined();
});

test("a right that goes while the call is read makes and ends no link", async () => {
  const all = await filledApp();
  const { app, parts, ids, open } = all;
  onTestFinished(() => app.close());
  let lose = false;
  app.addHook("preHandler", async () => void (lose && parts.db.prepare("UPDATE roles SET role = 'helper' WHERE account = ?").run(ids.mira)));
  const mira = open();
  await mira.signIn("mira");
  const [, made] = (await mira.call("POST", LINKS, USUAL)) as [number, { id: string }];
  lose = true;
  for (const answer of [await mira.call("POST", LINKS, USUAL), await mira.call("DELETE", `${LINKS}/${made.id}`)]) expect(answer).toEqual([403, { error: "forbidden" }]);
  expect(parts.db.prepare("SELECT count(*) FROM joinLinks").pluck().get()).toBe(1);
});

test("with 100 open requests it says later, whatever the name, and nothing is used up", async () => {
  const { make, ask, crowd, links, db } = await filled();
  const { token } = await make();
  crowd(MAX_REQUESTS);
  putOnList(db, "whitelist", "Mossfox");
  putOnList(db, "bans", "Griefer");
  for (const name of ["Wandervogel", "Mossfox", "Griefer"]) expect(await ask(token, name)).toBe("later");
  expect((await links())![0].used).toBe(0);
  db.exec("DELETE FROM joinRequests WHERE id = 1");
  expect(await ask(token)).toEqual(SENT);
});

test("one address sends 30 names an hour over all links, then it is later for it whatever the name, and for nobody else", async () => {
  const { make, ask, past, links, app, mojang, db } = await filled();
  const [one, two] = [await make(FOREVER), await make(FOREVER)];
  putOnList(db, "whitelist", "Mossfox");
  putOnList(db, "bans", "Griefer");
  const home = (i: number) => `2001:db8:1:2::${i.toString(16)}`;
  for (let i = 0; i < ADDRESS_NAMES; i++) expect(await ask((i % 2 ? one : two).token, "Mossfox", "", home(i))).toBe("listed");
  for (const name of ["Mossfox", "Griefer", "Wandervogel"]) for (const { token } of [one, two]) expect([name, await ask(token, name, "", home(99))]).toEqual([name, "later"]);
  // A header anyone can send is no other address.
  const { body } = await app.inject({ method: "POST", url: `/api/join/${one.token}`, remoteAddress: home(5), headers: { host: "localhost:8080", origin: LOCAL, "x-specula": "1", "x-forwarded-for": "198.51.100.7" }, payload: { name: "Mossfox", note: "" } });
  expect([body, mojang.asked]).toEqual(['"later"', 0]);
  expect(await ask(one.token, "Wandervogel", "", "2001:db8:1:3::1")).toEqual(SENT);
  past(HOUR);
  expect(await ask(one.token, "Zugvogel", "", home(1))).toEqual(SENT);
  expect((await links())!.map(({ used }) => used)).toEqual([0, 2]);
});

test("one link takes 300 names an hour from all addresses together, another link goes on, and one over its limit costs the address nothing", async () => {
  const { make, ask, parts, past, look, db } = await filled();
  const [one, two] = [await make(FOREVER), await make(FOREVER)];
  putOnList(db, "whitelist", "Mossfox");
  for (let i = 0; i < LINK_NAMES; i++) await ask(one.token, "Mossfox");
  expect(await ask(one.token, "Mossfox", "", "198.51.100.7")).toBe("later");
  expect([parts.addressNames.waitOf("198.51.100.7"), (await look(one.token))[1], await ask(two.token, "Mossfox")]).toEqual([0, expect.objectContaining({ status: "open" }), "listed"]);
  for (let i = 0; i < ADDRESS_NAMES; i++) await ask(one.token, "Mossfox", "", "198.51.100.7");
  expect(await ask(two.token, "Mossfox", "", "198.51.100.7")).toBe("listed");
  past(HOUR);
  expect(await ask(one.token)).toEqual(SENT);
});

test("when Mojang is down or has no lookup left it says later, and the name is given back", async () => {
  const { make, ask, parts, mojang, past, links } = await filled();
  const { token } = await make(FOREVER);
  const from = "198.51.100.7";
  mojang.lookup = async () => {
    throw new OutsideError("unreachable");
  };
  for (let i = 0; i < LOOKUPS; i++) expect(await ask(token, "Wandervogel", "", from)).toBe("later");
  expect([await ask(token), mojang.asked]).toEqual(["later", LOOKUPS]);
  mojang.lookup = async () => {};
  past(60_000);
  expect([await ask(token, "Wandervogel", "", from), (await links())![0].used]).toEqual([SENT, 1]);
  for (let i = 0; i < ADDRESS_NAMES - 2; i++) await ask(token, "Nobody", "", from);
  // Of its 30 only those that Mojang answered count.
  expect(parts.addressNames.waitOf(from)).toBe(0);
});

test("the answer page follows the request, and has the address only once they are in", async () => {
  const { make, sent, settle, answer, list, parts, db, past } = await filled();
  parts.config.publicUrl = LOCAL;
  const { token } = await make({ uses: 50 });
  const [yes, no, other] = [await sent(token), await sent(token, "Zugvogel"), await sent(token, "Spottvogel")];
  const all = { server: "survival", accent: null, icon: null, look: DEFAULT_JOIN_PAGE.look };
  expect(await yes()).toEqual({ ...all, status: "waiting", player: "Wandervogel", sent: { en: "", de: "" } });
  list("wandervogel");
  settle("Wandervogel", true);
  settle("Zugvogel", false);
  expect(await yes()).toEqual({ ...all, status: "accepted", player: "Wandervogel", address: "localhost", maintenance: false });
  expect([await no(), await other()]).toEqual([{ ...all, status: "declined", player: "Zugvogel" }, expect.objectContaining({ status: "waiting" })]);
  known = { maintenance: { since: 1, always: { operators: true, admins: true } } };
  expect(await yes()).toMatchObject({ status: "accepted", maintenance: true });
  // Said once: nothing changes it later.
  parts.sessions.change(() => setAnswer(db, "1", false));
  expect(await yes()).toMatchObject({ status: "accepted" });

  // No longer true: as for a token nobody knows.
  putOnList(db, "bans", "Wandervogel");
  expect(await yes()).toMatchObject({ status: "accepted" });
  putOnList(db, "bans", "OldName", MOJANGS);
  expect(await yes()).toBeNull();
  db.exec("DELETE FROM bans");
  expect(await yes()).toMatchObject({ status: "accepted" });
  db.exec("DELETE FROM whitelist");
  expect(await yes()).toBeNull();
  list("Wandervogel");
  // One that went without a word is not waiting any more.
  db.exec("DELETE FROM joinRequests");
  expect([await other(), await answer("constructor"), await answer(token)]).toEqual([null, null, null]);
  past(30 * DAY - 1);
  expect([await yes(), await no()]).toMatchObject([{ status: "accepted" }, { status: "declined" }]);
  past(1);
  expect([await yes(), await no()]).toEqual([null, null]);
});

test("the rows of the answer pages go after 30 days and with their server, and one from a clock that was ahead starts anew", async () => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  const { make, sent, past, db, parts, settle, now } = await filled();
  const ats = () => db.prepare("SELECT server, at FROM joinAnswers ORDER BY at").raw().all();
  const { token } = await make(FOREVER);
  await sent(token);
  settle("Wandervogel", false);
  past(30 * DAY - 1);
  vi.advanceTimersByTime(CLEAR);
  expect(ats()).toHaveLength(1);
  past(1);
  vi.advanceTimersByTime(CLEAR);
  expect(ats()).toEqual([]);
  past(365 * DAY);
  await sent(token);
  past(-365 * DAY);
  vi.advanceTimersByTime(CLEAR);
  expect(ats()).toEqual([["survival", now()]]);
  parts.sessions.change(() => forgetServer(db, "survival", 7));
  expect(ats()).toEqual([]);
});

test("switched off, links pause and nobody makes or ends one, requests and answer pages go on", async () => {
  const { make, look, ask, sent, adam, mira, live, settle, list, past, links, change, ids, db } = await filled();
  const turn = async (on: boolean) => expect((await adam.call("PATCH", "/api/servers/survival/settings", { join: { links: on } }))[0]).toBe(200);
  const [asks, short, usedUp] = [await make({ uses: 3 }), await make({ lasts: HOUR }), await make()];
  const theirs = await make({}, mira);
  await ask(usedUp.token, "Spottvogel");
  const at = await sent(asks.token);
  const page = await live(mira);
  await turn(false);
  expect(await page.links()).toBeNull();
  for (const { token } of [asks, short, usedUp]) expect([await look(token), await ask(token, "Zugvogel")]).toEqual([EXPIRED, "expired"]);
  for (const who of [adam, mira]) for (const answer of [await who.call("POST", LINKS, USUAL), await who.call("DELETE", `${LINKS}/${asks.id}`)]) expect(answer).toEqual([409, { error: "linksOff" }]);
  await make({}, adam, "creative");
  expect(await at()).toMatchObject({ status: "waiting" });
  list("Wandervogel");
  settle("Wandervogel", true);
  expect(await at()).toMatchObject({ status: "accepted" });
  // Who loses the right meanwhile has none afterwards.
  await change(ids.mira, { servers: { survival: "helper" } });
  past(HOUR);
  await turn(true);
  expect((await links())!.map(({ id }) => id)).toEqual([asks.id]);
  db.exec("DELETE FROM whitelist");
  expect([await look(short.token), await look(theirs.token), await look(usedUp.token), await ask(asks.token, "Zugvogel")]).toEqual([EXPIRED, EXPIRED, [200, { status: "used" }], SENT]);
});

test("a link keeps its own note when the server's changes, and one that needs a note refuses one without", async () => {
  const { make, look, ask, set, requests, links, db } = await filled();
  const all = [await make({ note: "off" }), await make({ note: "optional" }), await make({ note: "required" })];
  for (const note of ["required", "off"] as const) {
    set("join", { ...DEFAULT_JOIN_PAGE, note });
    expect(await Promise.all(all.map(async ({ token }) => ((await look(token))[1] as { page: { note: string } }).page.note))).toEqual(["off", "optional", "required"]);
  }
  putOnList(db, "whitelist", "Mossfox");
  for (const nothing of ["", "  ", "\n\r\n", "\u200b\u3164"]) for (const name of ["Wandervogel", "Mossfox"]) expect(await ask(all[2].token, name, nothing)).toBe("note");
  expect((await links())![0].used).toBe(0);
  expect([await ask(all[0].token, "One_1", "Hi"), await ask(all[1].token, "Two_2"), await ask(all[2].token, "Three_3", " Hi\n")]).toEqual([SENT, SENT, SENT]);
  expect(requests()).toEqual([["One_1", null, null], ["Two_2", null, null], ["Three_3", null, "Hi"]]);
});

test("when the answer cannot be written nothing is used up and no request is kept", async () => {
  const { make, ask, requests, links, db } = await filled();
  const { token } = await make();
  db.exec("CREATE TRIGGER full BEFORE INSERT ON joinAnswers BEGIN SELECT RAISE(ABORT, 'the disk is full'); END");
  expect([await ask(token), requests(), (await links())![0].used]).toEqual(["Something went wrong", [], 0]);
  db.exec("DROP TRIGGER full");
  expect(await ask(token)).toEqual(SENT);
});

test("links, their counts and the answer pages are there after a restart", async () => {
  const file = join(testFolder(), "specula.db");
  const start = () => openDb(file);
  const all = await filled({ db: start() });
  const { token } = await all.make({ ...FOREVER });
  const { answer } = (await all.ask(token)) as { answer: string };
  await all.app.close();
  all.db.close();
  const parts = testParts({ db: start(), clock: all.now });
  const app = buildApp(parts);
  onTestFinished(async () => (await app.close(), void parts.db.close()));
  const page = browser(app);
  expect([(await page.call("GET", `/api/join/answer/${answer}`))[1], (await page.call("GET", `/api/join/${token}`))[1]]).toMatchObject([{ status: "waiting", player: "Wandervogel" }, { status: "open" }]);
  expect(parts.db.prepare("SELECT used FROM joinLinks").pluck().get()).toBe(1);
});

test("links that a command on the machine ended leave the open pages too", async () => {
  const file = join(testFolder(), "specula.db");
  const { make, mira, live, parts, ids } = await filled({ db: openDb(file) });
  const other = openDb(file);
  onTestFinished(() => void (other.close(), parts.db.close()));
  await make({}, mira);
  const page = await live(mira);
  expect(await page.links()).toHaveLength(1);
  other.prepare("DELETE FROM joinLinks WHERE maker = ?").run(ids.mira);
  parts.live.look();
  expect(await page.links()).toEqual([]);
});

test("the database takes no half link of the team, and a maker who goes takes theirs along", async () => {
  const { db, ids } = await filled();
  const add = (id: string, maker: string, name: string, note: string, uses = "NULL", until = "1") => () => db.exec(`INSERT INTO joinLinks (tokenHash, server, createdAt, until, id, maker, name, note, uses) VALUES (randomblob(32), 'survival', 0, ${until}, ${id}, ${maker}, ${name}, ${note}, ${uses})`);
  const mira = `'${ids.mira}'`;
  for (const one of [add("'a'", "NULL", "''", "'off'"), add("NULL", mira, "''", "'off'"), add("'a'", mira, "NULL", "'off'"), add("'a'", mira, "''", "NULL"), add("'a'", mira, "''", "'maybe'"), add("'a'", mira, "''", "'off'", "0"), add("'a'", mira, "''", "'off'", "1", "NULL"), add("'a'", "'nobody'", "''", "'off'")]) expect(one).toThrow(/constraint/i);
  add("'a'", mira, "''", "'off'")();
  expect(add("'a'", mira, "''", "'off'")).toThrow(/constraint/i);
  db.exec(`DELETE FROM roles; DELETE FROM accounts WHERE id = ${mira}`);
  expect(db.prepare("SELECT count(*) FROM joinLinks").pluck().get()).toBe(0);
});
