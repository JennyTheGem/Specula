import { setImmediate } from "node:timers/promises";
import { afterEach, expect, onTestFinished, test, vi } from "vitest";
import { DEFAULT_JOIN_PAGE } from "../../shared/joinPage.ts";
import { MAX_REQUESTS, REQUEST_LASTS } from "../../shared/joinRequests.ts";
import type { JoinNote } from "../../shared/server.ts";
import { DEFAULT_SERVER_DISCORD, type ServerDiscord } from "../../shared/serverDiscord.ts";
import { buildApp } from "./app.ts";
import { buildDoor } from "./bot/door.ts";
import { forgetServer } from "./forgetServer.ts";
import { LOGGER } from "./http/shield.ts";
import { CLEAR, LINK_LASTS } from "./joinLinks.ts";
import { takeRequest } from "./joinRequests.ts";
import { LOOKUPS } from "./mojang.ts";
import { OutsideError } from "./outside.ts";
import type { Parts } from "./parts.ts";
import { filledApp, putOnList } from "./testAccounts.ts";
import { BOT_SECRET } from "./testParts.ts";

afterEach(() => void vi.useRealTimers());

const id = (n: number) => String(n).padStart(18, "1");
const ONE = id(10);
const PUBLIC = "http://localhost:8080";
const HOUR = 3_600_000;
const MOSSFOX = { id: "000000000000400080000000000000af", name: "Mossfox" };

const MOSSFOX_ID = "00000000-0000-4000-8000-0000000000af";

/** Two servers of the Discord server ONE, and a Mojang where every name belongs to someone. mojang.answer takes the place of what it says, lookups are the names it was asked for. */
async function filled() {
  let now = 1_800_000_000_000;
  let steady = 0;
  const mojang = { answer: async (name: string): Promise<object | null> => ({ ...MOSSFOX, name: name.toLowerCase() === "mossfox" ? "Mossfox" : name }), lookups: [] as string[] };
  const all = await filledApp({
    config: { botSecret: BOT_SECRET, publicUrl: PUBLIC },
    clock: () => now,
    steady: () => steady,
    async outside(address) {
      const name = address.split("/").at(-1)!;
      mojang.lookups.push(name);
      const answer = await mojang.answer(name);
      return answer && Buffer.from(JSON.stringify(answer));
    },
  });
  const { db } = all.parts;
  const door = buildDoor(all.parts)!;
  onTestFinished(async () => {
    await all.app.close();
    await door.close();
  });
  const set = (server: string, section: string, value: object) => db.prepare("INSERT OR REPLACE INTO settings VALUES (?, ?, ?)").run(server, section, JSON.stringify(value));
  const tie = (server: string, value: Partial<ServerDiscord> = {}) => set(server, "discord", { ...DEFAULT_SERVER_DISCORD, guild: ONE, ...value });
  tie("survival");
  tie("creative");
  /** The link of one person, or why there is none. */
  const link = async (person = 1, server = "survival", discordName = `person${person}`, more: object = {}) => {
    const answer = (await door.inject({ method: "POST", url: "/link", headers: { authorization: `Bearer ${BOT_SECRET}` }, payload: { guild: ONE, server, discordId: id(person), discordName, ...more } })).json();
    return (answer.address?.slice(`${PUBLIC}/join/`.length) ?? answer) as string;
  };
  const call = async (method: "GET" | "POST", token: string, payload?: object | string, app = all.app) => {
    const answer = await app.inject({ method, url: `/api/join/${encodeURIComponent(token)}`, headers: { host: "localhost:8080", origin: PUBLIC, "x-specula": "1", ...(payload !== undefined && { "content-type": "application/json" }) }, payload });
    return { status: answer.statusCode, answer: answer.json(), headers: answer.headers };
  };
  /** What the form gets, a code of an error too. */
  const send = async (token: string, name = "Mossfox", note = "") => {
    const { answer } = await call("POST", token, { name, note });
    return (answer.error ?? answer) as string;
  };
  return {
    ...all, db, mojang, tie, link, call, send,
    note: (note: JoinNote) => set("survival", "join", { ...DEFAULT_JOIN_PAGE, note }),
    wait: (waitHours: number) => set("survival", "join", { ...DEFAULT_JOIN_PAGE, waitHours }),
    /** A helper declines every open request of survival. */
    async decline() {
      const page = all.open();
      await page.signIn("jonas");
      for (const id of db.prepare("SELECT id FROM joinRequests WHERE server = 'survival'").pluck().all()) expect((await page.call("POST", `/api/servers/survival/requests/${id}`, { accept: false }))[0]).toBe(204);
    },
    declines: () => db.prepare("SELECT server, discordId, at FROM declines").raw().all(),
    look: async (token: string) => (await call("GET", token)).answer.status as string,
    rows: () => db.prepare("SELECT server, name, discordName, note FROM joinRequests ORDER BY id").raw().all(),
    crowd: (count: number) => {
      for (let i = 0; i < count; i++) db.prepare("INSERT INTO joinRequests (server, uuid, name, at) VALUES ('survival', 'u', 'Someone', 0)").run();
    },
    /** Someone signed in with a page open: every list of requests they got for survival, and all of the text. */
    async hears(name: string) {
      const page = all.open();
      await page.signIn(name);
      const live = await page.listen();
      return { text: live.text, requests: async () => (await setImmediate(), live.heard()).flatMap((event) => (event.type === "server" && event.server.id === "survival" ? [event.server.requests] : [])) };
    },
    past: (ms: number) => {
      now += ms;
      steady += ms;
    },
    now: () => now,
  };
}
const times = async <T,>(count: number, work: (i: number) => Promise<T>) => {
  const all: T[] = [];
  for (let i = 0; i < count; i++) all.push(await work(i));
  return all;
};

test("the form is kept with Mojang's name and UUID, the link works once, and nobody can keep the answer", async () => {
  const { link, call, look, db, now, send } = await filled();
  const token = await link();
  const { status, answer, headers } = await call("POST", token, { name: "MOSSFOX", note: " Hi\u0000\u202e\r\nthere " });
  expect([status, answer]).toEqual([200, "sent"]);
  expect([headers["content-type"], headers["cache-control"], headers["referrer-policy"], headers["x-robots-tag"], headers["set-cookie"]]).toEqual(["application/json; charset=utf-8", "no-store", "no-referrer", "noindex", undefined]);
  expect(db.prepare("SELECT server, uuid, name, discordId, discordName, note, at FROM joinRequests").raw().all()).toEqual([["survival", "00000000-0000-4000-8000-0000000000af", "Mossfox", id(1), "person1", "Hi \nthere", now()]]);
  expect([await look(token), await send(token)]).toEqual(["used", "used"]);
});

test("the language someone asked in goes with their request, a bot that does not say it means English, and no page gets it", async () => {
  const { link, send, db, hears } = await filled();
  const jonas = await hears("jonas");
  const ask = async (person: number, more?: object) => send(await link(person, "survival", undefined, more), `Player${person}`);
  expect([await ask(1, { language: "de" }), await ask(2, { language: "en" }), await ask(3)]).toEqual(Array(3).fill("sent"));
  expect(db.prepare("SELECT name, language FROM joinRequests ORDER BY id").raw().all()).toEqual([["Player1", "de"], ["Player2", "en"], ["Player3", "en"]]);
  expect((await jonas.requests()).at(-1)).toHaveLength(3);
  expect(jonas.text()).not.toContain("language");
});

test("the newest request of a person for a server counts, by the id, and those of others stay", async () => {
  const { link, send, rows, look } = await filled();
  const first = await link();
  await send(first, "Mossfox", "one");
  await send(await link(2), "Mossfox");
  await send(await link(1, "creative"), "Mossfox");
  const second = await link(1, "survival", "new.name");
  expect(await look(first)).toBe("expired");
  expect(await send(second, "Waldkauz")).toBe("sent");
  expect(rows()).toEqual([["survival", "Mossfox", "person2", null], ["creative", "Mossfox", "person1", null], ["survival", "Waldkauz", "new.name", null]]);
});

test("the note is what the server asks for now, and a missing one costs nothing", async () => {
  const { link, send, note, rows, mojang } = await filled();
  const token = await link();
  note("required");
  for (const nothing of ["", " \n ", "\u200b", "", "", ""]) expect(await send(token, "Mossfox", nothing)).toBe("note");
  expect(mojang.lookups).toEqual([]);
  expect(await send(token, "Mossfox", "x".repeat(300))).toBe("sent");
  note("off");
  expect(await send(await link(2), "Mossfox", "secret")).toBe("sent");
  expect(rows()).toEqual([["survival", "Mossfox", "person1", "x".repeat(200)], ["survival", "Mossfox", "person2", null]]);
});

test("what is no form is refused, costs nothing and asks nobody", async () => {
  const { link, call, send, mojang, look } = await filled();
  const token = await link();
  const INVALID = [400, { error: "invalid" }];
  const wrong = ["", "{", "[]", "null", {}, { name: "Mossfox" }, { note: "" }, { name: "Mossfox", note: "", extra: 1 }, { name: ["Mossfox"], note: "" }, { name: null, note: "" }, { name: "Mossfox", note: null }, ...["", "ab", "a b c", "@a", "Mossfox\n", "../x", "a".repeat(17), "\u0430bcd"].map((name) => ({ name, note: "" }))];
  // Twice, or the ten names an hour that can go without a request would hide what they cost.
  for (const body of [...wrong, ...wrong]) {
    const { status, answer } = await call("POST", token, body);
    expect([body, status, answer]).toEqual([body, ...INVALID]);
  }
  expect((await call("POST", token, { name: "Mossfox", note: "x".repeat(5000) })).status).toBe(413);
  expect([mojang.lookups, await look(token)]).toEqual([[], "open"]);
  // The longest one a page can send.
  expect((await call("POST", token, `{"name":"Mossfox","note":"${"\\ud83d\\ude00".repeat(200)}"}`)).answer).toBe("sent");
  expect(await send("a".repeat(43), "@a")).toBe("expired");
});

test("a link that is unknown, over, replaced or switched off takes no form, and asks nobody", async () => {
  const { link, send, tie, past, db, parts, mojang, rows } = await filled();
  const [first, second] = [await link(), await link()];
  for (const token of ["x", "a".repeat(43), "a".repeat(300), first]) expect(await send(token)).toBe("expired");
  for (const value of [{ whitelist: false }, { guild: id(20) }, { guild: null }]) {
    tie("survival", value);
    expect([value, await send(second)]).toEqual([value, "expired"]);
  }
  tie("survival");
  past(LINK_LASTS);
  expect(await send(second)).toBe("expired");
  const third = await link();
  parts.sessions.change(() => forgetServer(db, "survival", 7));
  expect([await send(third), mojang.lookups, rows()]).toEqual(["expired", [], []]);
});

test("a banned or listed name costs a try and no lookup, and after the fifth the link is over, for an hour and every new link", async () => {
  const { link, send, look, past, mojang, rows, call, note, db } = await filled();
  putOnList(db, "bans", "Griefer");
  putOnList(db, "whitelist", "Waldkauz");
  const first = await link();
  expect(await times(3, (i) => send(first, ["griefer", "WALDKAUZ", "Griefer"][i]))).toEqual(["refused", "listed", "refused"]);
  expect((await call("POST", first, { name: "Griefer", note: "" })).answer).toBe("refused");
  const second = await link();
  expect([await look(second), await send(second, "waldkauz")]).toEqual(["open", "listed"]);
  past(1000);
  note("required");
  // Over like any other, whatever is sent.
  for (const name of ["Waldkauz", "Mossfox"]) expect([await look(second), await send(second, name)]).toEqual(["expired", "expired"]);
  note("optional");
  expect(await link()).toEqual({ error: "noNamesLeft", waitFor: HOUR - 1000 });
  expect([mojang.lookups, rows()]).toEqual([[], []]);
  // Others and other servers go on.
  expect([await send(await link(2)), await send(await link(1, "creative"))]).toEqual(["sent", "sent"]);
  past(HOUR - 1001);
  expect(await link()).toEqual({ error: "noNamesLeft", waitFor: 1 });
  past(1);
  expect(await send(await link())).toBe("sent");
});

test("the link whose fifth name was refused stays over, also when the oldest one does not count any more", async () => {
  const { link, send, look, past, db } = await filled();
  putOnList(db, "whitelist", "Waldkauz");
  await send(await link(), "Waldkauz");
  past(HOUR - 1000);
  const token = await link();
  await times(4, () => send(token, "Waldkauz"));
  past(1000);
  expect([await look(token), await send(token)]).toEqual(["expired", "expired"]);
  expect(await send(await link())).toBe("sent");
});

test("five requests that went through are five names too", async () => {
  const { link, send, look } = await filled();
  expect(await times(4, async () => send(await link()))).toEqual(Array(4).fill("sent"));
  const last = await link();
  expect([await send(last), await look(last)]).toEqual(["sent", "used"]);
  expect(await link()).toEqual({ error: "noNamesLeft", waitFor: HOUR });
});

/** The first person came in as Griefer, who is banned. */
function banFirst(db: Parts["db"]) {
  db.prepare("INSERT INTO discordNames VALUES ('survival', ?, 'Griefer', ?, 'an.older.name')").run("1".repeat(36), id(1));
  putOnList(db, "bans", "GrieferToday");
}

test("a ban of the Discord person counts for every name they send on that server, and Mojang is not asked", async () => {
  const { link, send, rows, db, mojang } = await filled();
  const token = await link();
  banFirst(db);
  expect([await send(token, "Waldkauz"), mojang.lookups.length]).toEqual(["refused", 0]);
  expect([await send(await link(2), "Waldkauz"), await send(await link(1, "creative"), "Waldkauz")]).toEqual(["sent", "sent"]);
  db.exec("DELETE FROM bans");
  expect([await send(token, "Waldkauz"), rows().length]).toEqual(["sent", 3]);
});

test("a ban counts for that person under a new user name too, and for nobody who has their old one or whose player had the same name once", async () => {
  const { link, send, db } = await filled();
  const [renamed, taken] = [await link(1, "survival", "new.name"), await link(2, "survival", "an.older.name")];
  banFirst(db);
  expect([await send(renamed, "Waldkauz"), await send(taken, "Waldkauz")]).toEqual(["refused", "sent"]);
  db.prepare("INSERT INTO discordNames VALUES ('survival', ?, 'GrieferToday', ?, 'person3')").run("2".repeat(36), id(3));
  expect(await send(await link(3), "Waldkauz")).toBe("sent");
});

test("after the lookup only the id counts: a banned or listed player under a new name is found, and nobody else with an old one", async () => {
  const { link, send, db, mojang } = await filled();
  mojang.answer = async (name) => {
    // Between the two looks the lists get someone who had the name before.
    db.exec("DELETE FROM bans; DELETE FROM whitelist");
    putOnList(db, "bans", name);
    putOnList(db, "whitelist", name);
    return { ...MOSSFOX, name };
  };
  expect(await send(await link(), "Waldkauz")).toBe("sent");
  mojang.answer = async (name) => ({ ...MOSSFOX, name });
  putOnList(db, "whitelist", "OldFox", MOSSFOX_ID);
  expect(await send(await link(2), "Birke")).toBe("listed");
  putOnList(db, "bans", "OldFox", MOSSFOX_ID);
  expect(await send(await link(3), "Birke")).toBe("refused");
});

test("a name nobody has costs a try", async () => {
  const { link, send, look, mojang, rows } = await filled();
  mojang.answer = async () => null;
  const token = await link();
  expect(await times(5, () => send(token, "Nobody"))).toEqual(Array(5).fill("noSuchPlayer"));
  expect([await look(token), await send(token), mojang.lookups.length, rows()]).toEqual(["expired", "expired", 5, []]);
});

test("Mojang down, too many lookups and 100 open requests say later and cost nothing the first five times", async () => {
  const { link, send, mojang, parts, past, crowd, db, look } = await filled();
  const token = await link();
  const answer = mojang.answer;
  mojang.answer = async () => {
    throw new OutsideError("unreachable");
  };
  expect(await times(3, () => send(token))).toEqual(Array(3).fill("later"));
  mojang.answer = answer;
  await times(LOOKUPS - 3, () => parts.mojang.playerCalled("Mossfox"));
  expect(await times(2, () => send(token))).toEqual(Array(2).fill("later"));
  expect(mojang.lookups).toHaveLength(LOOKUPS);
  past(60_000);
  crowd(MAX_REQUESTS);
  // Nor does it tell anything of a name then.
  putOnList(db, "whitelist", "Waldkauz");
  expect(await times(7, () => send(token, "Waldkauz"))).toEqual(Array(7).fill("later"));
  expect([mojang.lookups.length, await look(token)]).toEqual([LOOKUPS, "open"]);
  db.exec("DELETE FROM joinRequests WHERE id = 1");
  expect(await send(token)).toBe("sent");
  // Their own is one of the 100: the newest takes its place.
  expect(await send(await link())).toBe("sent");
});

test("one person gets no more than ten names an hour past a Mojang that is down or used up, so nobody guesses for free", async () => {
  const { link, send, mojang, look, past, db } = await filled();
  const { answer } = mojang;
  putOnList(db, "whitelist", "Waldkauz");
  mojang.answer = async () => {
    throw new OutsideError("unreachable");
  };
  const token = await link();
  expect(await times(10, (i) => send(token, `Guess${i}`))).toEqual(Array(10).fill("later"));
  expect([await look(token), await send(token, "Waldkauz"), mojang.lookups.length]).toEqual(["expired", "expired", 10]);
  expect(await link()).toEqual({ error: "noNamesLeft", waitFor: HOUR });
  // Someone else still has all of theirs, also while no lookup is left.
  await times(20, async (i) => send(await link(20 + i)));
  const other = await link(2);
  expect(await times(11, (i) => send(other, `Guess${i}`))).toEqual([...Array(10).fill("later"), "expired"]);
  expect(mojang.lookups).toHaveLength(LOOKUPS);
  mojang.answer = answer;
  past(HOUR);
  expect(await send(await link())).toBe("sent");
});

/** A Mojang that answers only when the test lets it. */
function slowly(mojang: { answer: (name: string) => Promise<object | null> }) {
  const waiting: (() => void)[] = [];
  const { answer } = mojang;
  mojang.answer = async (name) => {
    await new Promise<void>((resolve) => waiting.push(resolve));
    return answer(name);
  };
  return { asked: (count: number) => vi.waitFor(() => expect(waiting).toHaveLength(count)), go: (i: number) => waiting[i]() };
}

test("two forms at once with a slow lookup make one request", async () => {
  const { link, send, mojang, rows, look, db } = await filled();
  putOnList(db, "whitelist", "Haselmaus");
  const token = await link();
  // So the two are the last names of the hour.
  await times(3, () => send(token, "Haselmaus"));
  const slow = slowly(mojang);
  const both = [send(token, "Mossfox"), send(token, "Waldkauz")];
  await slow.asked(2);
  slow.go(1);
  expect(await both[1]).toBe("sent");
  slow.go(0);
  expect([await both[0], await look(token), rows()]).toEqual(["used", "used", [["survival", "Waldkauz", "person1", null]]]);
});

test("a link whose request went through says so, also when another form sent with it used up the last name", async () => {
  const { link, send, mojang, look, rows, db } = await filled();
  putOnList(db, "whitelist", "Haselmaus");
  const token = await link();
  await times(3, () => send(token, "Haselmaus"));
  const { answer } = mojang;
  mojang.answer = async (name) => (name === "Nobody" ? null : answer(name));
  const slow = slowly(mojang);
  const both = [send(token, "Nobody"), send(token, "Mossfox")];
  await slow.asked(2);
  slow.go(1);
  expect(await both[1]).toBe("sent");
  slow.go(0);
  expect([await both[0], await look(token), rows().length]).toEqual(["noSuchPlayer", "used", 1]);
});

test("the fifth name still goes through while its lookup runs, a sixth at the same time does not", async () => {
  const { link, send, mojang, rows, db } = await filled();
  putOnList(db, "whitelist", "Waldkauz");
  const token = await link();
  await times(4, () => send(token, "Waldkauz"));
  const slow = slowly(mojang);
  const fifth = send(token);
  await slow.asked(1);
  expect(await send(token)).toBe("expired");
  slow.go(0);
  expect([await fifth, rows().length]).toEqual(["sent", 1]);
});

test("what changed while the name was looked up counts, and nothing is kept", async () => {
  type All = Awaited<ReturnType<typeof filled>>;
  const cases: [answer: string, change: (all: All) => unknown][] = [
    ["expired", ({ tie }) => tie("survival", { whitelist: false })],
    ["expired", ({ tie }) => tie("survival", { guild: null })],
    ["expired", ({ past }) => past(LINK_LASTS)],
    ["expired", ({ link }) => link()],
    ["expired", ({ parts, db }) => parts.sessions.change(() => forgetServer(db, "survival", 7))],
    ["note", ({ note }) => note("required")],
    ["refused", ({ db }) => putOnList(db, "bans", "OldFox", MOSSFOX_ID)],
    ["refused", ({ db }) => banFirst(db)],
    ["listed", ({ db }) => putOnList(db, "whitelist", "OldFox", MOSSFOX_ID)],
    ["later", ({ crowd }) => crowd(MAX_REQUESTS)],
  ];
  for (const [answer, change] of cases) {
    const all = await filled();
    const token = await all.link();
    const slow = slowly(all.mojang);
    const sent = all.send(token);
    await slow.asked(1);
    await change(all);
    const before = all.rows();
    slow.go(0);
    expect([String(change), await sent, all.rows()]).toEqual([String(change), answer, before]);
  }
});

test("a note or a place that is missing only after the lookup costs nothing the first five times either", async () => {
  const { link, send, look, note, crowd, mojang, db } = await filled();
  const token = await link();
  const { answer } = mojang;
  mojang.answer = (name) => (note("required"), answer(name));
  expect(await times(3, () => (note("off"), send(token)))).toEqual(Array(3).fill("note"));
  mojang.answer = (name) => (crowd(MAX_REQUESTS), answer(name));
  const full = (count: number) => times(count, () => (note("off"), db.exec("DELETE FROM joinRequests"), send(token)));
  expect([await full(6), await look(token)]).toEqual([Array(6).fill("later"), "open"]);
  expect([await full(1), await look(token)]).toEqual([["later"], "expired"]);
  mojang.answer = answer;
  db.exec("DELETE FROM joinRequests");
  expect(await send(await link(2))).toBe("sent");
});

test("when the request cannot be written the link still works, and the error tells nothing of them", async () => {
  const { link, parts, call, send, db, look } = await filled();
  const lines: string[] = [];
  const app = buildApp(parts, { logger: { ...LOGGER, stream: { write: (line: string) => void lines.push(line) } } });
  onTestFinished(() => app.close());
  const token = await link();
  db.exec("CREATE TRIGGER full BEFORE UPDATE ON joinLinks BEGIN SELECT RAISE(ABORT, 'the disk is full'); END");
  for (const { status, answer } of await times(5, () => call("POST", token, { name: "Mossfox", note: "my secret" }, app))) expect([status, answer]).toEqual([500, { error: "Something went wrong" }]);
  expect([lines.length, db.prepare("SELECT count(*) FROM joinRequests").pluck().get(), await look(token)]).toEqual([5, 0, "open"]);
  expect(lines[0]).toContain("the disk is full");
  expect(lines.join()).not.toMatch(new RegExp(`${token}|my secret|Mossfox|person1|${id(1)}`));
  db.exec("DROP TRIGGER full");
  expect(await send(token)).toBe("sent");
});

test("a request goes by itself after 30 days, and the open pages hear it", async () => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  const { link, send, past, rows, hears } = await filled();
  await send(await link());
  past(1000);
  await send(await link(2));
  past(REQUEST_LASTS - 1001);
  vi.advanceTimersByTime(CLEAR);
  expect(rows()).toHaveLength(2);
  const { requests } = await hears("jonas");
  past(1);
  vi.advanceTimersByTime(CLEAR);
  expect(rows()).toEqual([["survival", "Mossfox", "person2", null]]);
  expect((await requests()).map((all) => all.map(({ discord }) => discord))).toEqual([["person2", "person1"], ["person2"]]);
});

test("a request from a time when the clock was ahead goes 30 days after the clock is right again", async () => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  const { link, send, past, hears, db, now } = await filled();
  const ats = () => db.prepare("SELECT at FROM joinRequests ORDER BY id").pluck().all();
  await send(await link());
  const right = now();
  past(365 * 24 * HOUR);
  await send(await link(2));
  past(-365 * 24 * HOUR);
  const { requests } = await hears("jonas");
  vi.advanceTimersByTime(CLEAR);
  expect(ats()).toEqual([right, right]);
  expect((await requests()).at(-1)!.map(({ at }) => at)).toEqual([right, right]);
  // Said once, not each round.
  vi.advanceTimersByTime(CLEAR);
  expect(await requests()).toHaveLength(2);
  past(REQUEST_LASTS - 1);
  vi.advanceTimersByTime(CLEAR);
  expect(ats()).toHaveLength(2);
  past(1);
  vi.advanceTimersByTime(CLEAR);
  expect(ats()).toEqual([]);
});

test("every open page of who sees the server hears a request once it is kept, the newest first, and never the Discord id or UUID", async () => {
  const { link, send, hears, now, past, db } = await filled();
  const pages = [await hears("adam"), await hears("mira"), await hears("jonas")];
  await send(await link(), "Mossfox", "Hi");
  past(1000);
  await send(await link(2), "Waldkauz");
  const [first, second] = [{ id: "1", name: "Mossfox", discord: "person1", at: now() - 1000, note: "Hi" }, { id: "2", name: "Waldkauz", discord: "person2", at: now() }];
  for (const { requests, text } of pages) {
    expect(await requests()).toEqual([[], [first], [second, first]]);
    expect(text()).not.toMatch(new RegExp(`${id(1)}|${id(2)}|0000000000af`));
  }
  // A page that opens later gets them too. An id never comes back.
  await send(await link(2), "Haselmaus");
  db.exec("DELETE FROM joinRequests WHERE id = 3");
  await send(await link(2), "Haselmaus");
  expect((await (await hears("jonas")).requests()).at(-1)!.map(({ id }) => id)).toEqual(["4", "1"]);
});

test("who sees another server only hears nothing, and a refused form tells nobody", async () => {
  const { link, send, hears, fill, db } = await filled();
  await fill.account("nora", { roles: { creative: "admin" } });
  const [nora, jonas] = [await hears("nora"), await hears("jonas")];
  db.exec("CREATE TRIGGER full BEFORE UPDATE ON joinLinks BEGIN SELECT RAISE(ABORT, 'the disk is full'); END");
  expect(await send(await link())).toBe("Something went wrong");
  expect(await jonas.requests()).toEqual([[]]);
  db.exec("DROP TRIGGER full");
  await send(await link(), "Mossfox");
  expect([(await jonas.requests()).length, await nora.requests(), nora.text().includes("Mossfox")]).toEqual([2, [], false]);
});

test("an open request is taken once, by its id and only on its own server", async () => {
  const { link, send, rows, crowd, parts, db } = await filled();
  const take = (server: string, id: string) => parts.sessions.change(() => takeRequest(db, server, id));
  await send(await link());
  await send(await link(2, "creative"), "Waldkauz");
  crowd(1);
  const before = rows();
  for (const id of ["", "0", "-1", "4", "1x", " 1", "1 ", "01", "+1", "1.0", "1e0", "0x1", "1\u0000", "1' OR '1", "9".repeat(400), String(2 ** 63)]) expect([id, take("survival", id)]).toEqual([id, null]);
  expect([take("creative", "1"), take("survival", "2"), take("nowhere", "1"), rows()]).toEqual([null, null, null, before]);
  expect(take("survival", "1")).toEqual({ uuid: "00000000-0000-4000-8000-0000000000af", name: "Mossfox", discordId: id(1) });
  expect([take("survival", "1"), rows()]).toEqual([null, before.slice(1)]);
  expect(take("survival", "3")).toEqual({ uuid: "u", name: "Someone", discordId: null });
});

test("a taken request is open again when the change it was taken in fails", async () => {
  const { link, send, rows, parts, db } = await filled();
  await send(await link());
  const before = rows();
  const fails = () =>
    parts.sessions.change(() => {
      expect([takeRequest(db, "survival", "1")?.name, rows()]).toEqual(["Mossfox", []]);
      throw new Error("the whitelist did not take them");
    });
  expect(fails).toThrow("did not take them");
  expect(rows()).toEqual(before);
});

test("the database takes no half person", async () => {
  const { db } = await filled();
  const add = (person: string) => () => db.exec(`INSERT INTO joinRequests (server, uuid, name, discordId, discordName, at) VALUES ('survival', 'u', 'n', ${person}, 0)`);
  for (const person of ["'1', NULL", "NULL, 'n'"]) expect(add(person), person).toThrow(/constraint/i);
  add("'1', 'n'")();
  expect(add("'1', 'other'")).toThrow(/constraint/i);
});

test("after a decline that person waits an hour for that server, under every name, and nobody else does", async () => {
  const { link, send, decline, past, look, rows } = await filled();
  await send(await link());
  const [open, used] = [await link(), await link(3)];
  await send(used);
  await decline();
  // Made before they were declined.
  expect([await look(open), await send(open, "Waldkauz"), await look(used)]).toEqual(["expired", "expired", "used"]);
  expect(await link(1, "survival", "new.name")).toEqual({ error: "declined", waitFor: HOUR });
  expect([await send(await link(1, "creative")), await send(await link(2))]).toEqual(["sent", "sent"]);
  past(HOUR - 60_000);
  expect(await link()).toEqual({ error: "declined", waitFor: 60_000 });
  past(60_000);
  expect([await send(await link()), rows().length]).toEqual(["sent", 3]);
});

test("the wait that is saved now counts, also for someone declined before, and 0 is none", async () => {
  const { link, send, decline, past, wait, look } = await filled();
  const token = await link();
  await send(token);
  const open = await link();
  wait(0);
  await decline();
  expect(await look(open)).toBe("open");
  wait(168);
  past(2 * HOUR);
  expect(await link()).toEqual({ error: "declined", waitFor: 166 * HOUR });
  wait(3);
  expect(await link()).toEqual({ error: "declined", waitFor: HOUR });
  wait(0);
  expect(await send(await link())).toBe("sent");
});

test("a decline while the name is looked up ends that form too", async () => {
  const { link, send, decline, mojang, rows } = await filled();
  await send(await link());
  const token = await link();
  const slow = slowly(mojang);
  const sent = send(token);
  await slow.asked(1);
  await decline();
  slow.go(0);
  expect([await sent, rows()]).toEqual(["expired", []]);
});

test("who was declined is forgotten after the longest wait, and a clock that is set back makes nobody wait longer than the wait", async () => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  const { link, send, decline, past, declines, now, db } = await filled();
  db.exec("INSERT INTO joinRequests (server, uuid, name, at) VALUES ('survival', 'u', 'FromALink', 0)");
  await send(await link());
  await decline();
  expect(declines()).toEqual([["survival", id(1), now()]]);
  past(168 * HOUR - 1);
  vi.advanceTimersByTime(CLEAR);
  expect(declines()).toHaveLength(1);
  past(1);
  vi.advanceTimersByTime(CLEAR);
  expect(declines()).toEqual([]);
  await send(await link());
  await decline();
  past(-365 * 24 * HOUR);
  expect(await link()).toEqual({ error: "declined", waitFor: HOUR });
  vi.advanceTimersByTime(CLEAR);
  expect(declines()).toEqual([["survival", id(1), now()]]);
  past(HOUR);
  expect(await send(await link())).toBe("sent");
});
