import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { USUAL_LINK } from "../joinLinks";
import { MAX_REQUESTS } from "../joinRequests";
import { createSample } from "./sample";
import { SAMPLE_ICON } from "./sampleIcon";
import { DEFAULT_STATUS_PAGE } from "./statusPage";
import type { LinkPlan, PublicStatus, ServerEvent } from "./types";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const as = (name: string) => localStorage.setItem("specula-sample-session", name);
/** Someone from nowhere: no session. */
const stranger = () => as("");

beforeEach(() => {
  vi.useFakeTimers();
  // Keeps players from coming and going on their own.
  vi.spyOn(Math, "random").mockReturnValue(0.99);
  as(JSON.stringify({ name: "admin", admin: true, typedAt: Date.now() }));
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function setup() {
  const { api, hands } = createSample();
  const settle = async <T>(work: Promise<T>) => (await Promise.all([work.catch((error: Error) => error), vi.advanceTimersByTimeAsync(1000)]))[0];
  const survival = () => hands.servers().find((s) => s.id === "survival")!;
  const make = async (plan: Partial<LinkPlan> = {}, id = "survival") => {
    const made = await settle(api.makeLink(id, { ...USUAL_LINK, ...plan, note: plan.note ?? (plan.direct ? "off" : "optional") }));
    if (made instanceof Error) throw made;
    return { ...made, token: made.address.split("/join/")[1] };
  };
  const ask = async (token: string, name: string, note = "") => settle(api.requestJoin(token, name, note));
  const answerOf = async (token: string, name: string) => {
    const sent = await ask(token, name);
    if (typeof sent !== "object" || sent instanceof Error) throw new Error(`Not sent: ${String(sent)}`);
    return () => settle(api.joinAnswer(sent.answer));
  };
  const admin = () => as(JSON.stringify({ name: "admin", admin: true, typedAt: Date.now() }));
  return { api, hands, settle, survival, make, ask, answerOf, admin };
}

test("a link that asks makes a request, a direct one a whitelist entry, and neither tells its token again", async () => {
  const { api, survival, make, ask, admin, settle } = setup();
  const asks = await make({ uses: 2 });
  const direct = await make({ direct: true, lasts: HOUR });
  expect(asks.address).toMatch(/^http.*\/join\/[0-9a-f]{32}$/);
  expect(asks.token).not.toBe(direct.token);
  expect(survival().links!.map(({ id, by, uses, used, direct: at }) => [id, by, uses, used, at])).toEqual([[direct.id, "admin", 1, 0, true], [asks.id, "admin", 2, 0, false], ["l1", "mira", 5, 1, false], ["l2", "admin", null, 12, false]]);
  expect(JSON.stringify(survival())).not.toContain(asks.token);

  stranger();
  expect(await settle(api.invite(asks.token))).toMatchObject({ status: "open", server: "Survival", discord: null, direct: false });
  expect(await settle(api.invite(direct.token))).toMatchObject({ status: "open", discord: null, direct: true });
  const before = survival().whitelist;
  expect(await ask(asks.token, "Wandervogel", "Hi")).toEqual({ answer: expect.stringMatching(/^[0-9a-f]{32}$/) });
  expect(survival().requests[0]).toMatchObject({ name: "Wandervogel", discord: null, note: "Hi" });
  expect(survival().whitelist).toEqual(before);
  expect(survival().links!.find(({ id }) => id === asks.id)?.used).toBe(1);

  expect(await ask(direct.token, "Zugvogel", "Hi")).toEqual({ answer: expect.any(String) });
  expect(survival().whitelist[0]).toBe("Zugvogel");
  expect(survival().requests.map((r) => r.name)).not.toContain("Zugvogel");
  expect(survival().links!.map(({ id }) => id)).toEqual([asks.id, "l1", "l2"]);
  admin();
  expect((await api.player("survival", "Zugvogel"))!.listed).toEqual({ at: expect.any(Number), by: "admin", link: true });
  expect((await api.activity({ server: "survival" })).entries.slice(0, 3)).toMatchObject([
    { kind: "joinedByLink", by: "server", player: "Zugvogel", account: "admin" },
    { kind: "linkMade", direct: true, uses: 1, lasts: HOUR },
    { kind: "linkMade", direct: false, uses: 2, lasts: 7 * DAY },
  ]);
});

test("every value of a link is checked, and 20 can be open", async () => {
  const { api, hands, survival, make, settle } = setup();
  for (const wrong of [{ lasts: 5 }, { lasts: Infinity }, { lasts: "3600000" }, { uses: 0 }, { uses: 51 }, { uses: 1.5 }, { uses: "3" }, { uses: undefined }, { uses: Infinity }, { uses: -1 }, { uses: false }, { uses: "" }, { lasts: null }, { lasts: null, uses: 50 }, { lasts: null, uses: undefined }, { lasts: undefined, uses: null }, { lasts: undefined }, { lasts: undefined, uses: undefined }, { lasts: null, uses: 0 }, { lasts: null, uses: NaN }, { lasts: null, uses: Infinity }, { lasts: Infinity, uses: null }, { lasts: 0, uses: null }, { lasts: "null", uses: null }, { lasts: null, uses: null, direct: null }, { uses: NaN }, { uses: [2] }, { uses: {} }, { lasts: NaN }, { lasts: [HOUR] }, { direct: 1 }, { direct: undefined }, { direct: true }, { direct: true, note: "required" }, { note: "" }, { note: true }, { note: null }, { note: undefined }, { note: ["off"] }, { note: "Required" }, { name: "n".repeat(41) }, { name: "two\nlines" }, { name: "a\u0007b" }, { name: "\u2028" }, { name: "\u200b\u2060" }, ...["\u3164", "\u2800", "\ufe0f", "\u034f", "\ud800", "\u202eForum", "Forum \u2067x", "\u2069\u202eForum"].map((name) => ({ name })), { name: " " }, { name: "Forum " }, { name: 5 }, { name: null }, { name: undefined }, { name: ["Forum"] }]) {
    expect([wrong, await settle(api.makeLink("survival", { ...USUAL_LINK, ...wrong } as LinkPlan))]).toEqual([wrong, new Error("Not a link that can be made")]);
  }
  const forever = { ...USUAL_LINK, lasts: null, uses: null };
  for (const lasts of [HOUR, DAY, 7 * DAY, 30 * DAY]) for (const uses of [50, null]) await make({ lasts, uses });
  for (let i = survival().links!.length; i < 19; i++) hands.makeLink("survival", forever);
  // Two at once for the last place, one of them without an end.
  const both = await Promise.all([settle(api.makeLink("survival", USUAL_LINK)), settle(api.makeLink("survival", forever))]);
  expect(both.filter((one) => one instanceof Error)).toEqual([new Error("Too many links are open")]);
  expect(survival().links!).toHaveLength(20);
  // Another server has its own.
  await make({}, "creative");
  await api.endLink("survival", survival().links![0].id);
  await make();
});

test("a name is for the team: it is in the list, twice too, and never on a page of a player, in the log or for a helper", async () => {
  const { api, hands, survival, make, ask, settle, admin } = setup();
  const name = "Forum <b>\u05d0</b> \ud83c\udf32 $t(links.end)";
  const direct = await make({ name, direct: true, uses: 2 });
  const asks = await make({ name });
  const none = await make();
  // Joined emoji, a flag, marks on letters and the marks of right to left text stay.
  for (const fine of ["\ud83c\udf32".repeat(40), "\ud83d\udc69\u200d\ud83c\udf3e", "\ud83c\udde9\ud83c\uddea", "e\u0301", "\u05d0!\u200f"]) expect((await make({ name: fine })).id).toBeTruthy();
  expect(survival().links!.slice(-5, -2).map((link) => [link.id, link.name])).toEqual([[none.id, ""], [asks.id, name], [direct.id, name]]);
  stranger();
  const seen: unknown[] = [];
  for (const { token } of [direct, asks]) {
    seen.push(await settle(api.invite(token)));
    const sent = await ask(token, token === direct.token ? "Zugvogel" : "Wandervogel");
    seen.push(sent, await settle(api.joinAnswer((sent as { answer: string }).answer)));
  }
  expect(seen).toMatchObject([{ status: "open" }, {}, { status: "accepted" }, { status: "open" }, {}, { status: "waiting" }]);
  admin();
  await api.endLink("survival", direct.id);
  seen.push(await api.activity({ server: "survival" }));
  as("jonas");
  const events: ServerEvent[] = [];
  api.connect((event) => events.push(event))();
  expect(events.find((event) => event.type === "server")).toMatchObject({ server: { id: "survival", links: [] } });
  seen.push(events);
  expect(JSON.stringify(seen)).not.toContain("Forum");
  hands.end();
});

test("a 1 day link without a limit lets 60 players in, is over after a day, and no player can tell", async () => {
  const { api, survival, make, ask, settle, admin } = setup();
  const [any, asks] = [await make({ lasts: DAY, uses: null, direct: true, name: "Forum" }), await make({ lasts: DAY, uses: null })];
  const usual = await make({ lasts: DAY, uses: 1, direct: true });
  const of = (id: string) => survival().links!.find((link) => link.id === id);
  expect(of(any.id)).toMatchObject({ until: expect.any(Number), uses: null, used: 0 });
  stranger();
  expect(await settle(api.invite(any.token))).toEqual(await settle(api.invite(usual.token)));
  const answers: string[] = [];
  for (let i = 0; i < 60; i++) {
    const sent = await ask(any.token, `Vogel_${i}`);
    expect(sent).toEqual({ answer: expect.any(String) });
    answers.push((sent as { answer: string }).answer);
  }
  const theirs = await ask(usual.token, "Zugvogel");
  // What someone who used it sees has nothing more than after one with a limit.
  const [last, other] = [await settle(api.joinAnswer(answers[59])), await settle(api.joinAnswer((theirs as { answer: string }).answer))];
  expect(last).toEqual({ ...other, player: "Vogel_59" });
  expect(await ask(asks.token, "Wandervogel")).toEqual({ answer: expect.any(String) });
  expect(survival().whitelist).toEqual(expect.arrayContaining(["Vogel_0", "Vogel_59"]));
  expect([of(any.id)?.used, of(asks.id)?.used]).toEqual([60, 1]);
  admin();
  expect((await api.player("survival", "Vogel_59"))!.listed).toEqual({ at: expect.any(Number), by: "admin", link: true });
  // The switch only pauses it.
  await settle(api.saveSettings("survival", { join: { links: false } }));
  expect(await settle(api.invite(any.token))).toEqual({ status: "expired" });
  await settle(api.saveSettings("survival", { join: { links: true } }));
  expect(await settle(api.invite(any.token))).toMatchObject({ status: "open" });
  await vi.advanceTimersByTimeAsync(DAY);
  expect([of(any.id), of(asks.id)]).toEqual([undefined, undefined]);
  for (const { token } of [any, asks]) expect([await settle(api.invite(token)), await ask(token, "Singvogel")]).toEqual([{ status: "expired" }, "expired"]);
});

test("one without an end works after 31 days and 60 players until someone ends it, and no player can tell", async () => {
  const { api, survival, make, ask, settle, admin } = setup();
  const [forever, asks] = [await make({ lasts: null, uses: null, direct: true, name: "Forum" }), await make({ lasts: null, uses: null })];
  const usual = await make({ direct: true, lasts: 30 * DAY });
  const of = (id: string) => survival().links!.find((link) => link.id === id);
  expect(of(forever.id)).toMatchObject({ until: null, uses: null, used: 0 });
  stranger();
  // The same answer as for one that ends.
  expect(await settle(api.invite(forever.token))).toEqual(await settle(api.invite(usual.token)));
  await vi.advanceTimersByTimeAsync(31 * DAY);
  expect([of(usual.id), await settle(api.invite(usual.token))]).toEqual([undefined, { status: "expired" }]);
  for (let i = 0; i < 60; i++) expect(await ask(forever.token, `Vogel_${i}`)).toEqual({ answer: expect.any(String) });
  expect(await ask(asks.token, "Wandervogel")).toEqual({ answer: expect.any(String) });
  expect(survival().whitelist).toEqual(expect.arrayContaining(["Vogel_0", "Vogel_59"]));
  expect([of(forever.id)?.used, of(asks.id)?.used]).toEqual([60, 1]);
  expect(await settle(api.invite(forever.token))).toMatchObject({ status: "open" });

  admin();
  // It pauses with the switch.
  await settle(api.saveSettings("survival", { join: { links: false } }));
  expect(await settle(api.invite(forever.token))).toEqual({ status: "expired" });
  await settle(api.saveSettings("survival", { join: { links: true } }));
  expect(of(forever.id)?.used).toBe(60);
  await api.endLink("survival", forever.id);
  expect(of(forever.id)).toBeUndefined();
  expect([await settle(api.invite(forever.token)), await ask(forever.token, "Zugvogel")]).toEqual([await settle(api.invite("nope")), "expired"]);
});

test("one without an end goes with its maker's right, and with a password an admin sets", async () => {
  const { api, survival, make, ask, settle, admin } = setup();
  const mine = () => survival().links!.filter(({ by }) => by === "mira").map(({ id }) => id);
  as("mira");
  const first = await make({ lasts: null, uses: null });
  admin();
  await settle(api.changeAccount("a2", { admin: false, servers: { survival: "helper" } }));
  expect([mine(), await ask(first.token, "Wandervogel")]).toEqual([[], "expired"]);
  await settle(api.changeAccount("a2", { admin: false, servers: { survival: "moderator" } }));
  as("mira");
  const second = await make({ lasts: null, uses: null });
  expect(mine()).toEqual([second.id]);
  admin();
  await settle(api.changeAccount("a2", { password: "a long new password" }));
  expect([mine(), await ask(second.token, "Wandervogel")]).toEqual([[], "expired"]);
});

test("a ban wins and a refused, listed or wrong name uses nothing up, for both kinds", async () => {
  for (const direct of [false, true]) {
    const { api, survival, make, ask, settle } = setup();
    const { token } = await make({ direct });
    expect(await ask(token, "XX_Griefer_xx")).toBe("refused");
    expect(survival().whitelist).not.toContain("XX_Griefer_xx");
    // Still on the whitelist, but the ban wins.
    await api.ban("survival", "Birkenrinde", "", HOUR);
    expect(await ask(token, "birkenrinde")).toBe("refused");
    expect(await ask(token, "mossfox")).toBe("listed");
    expect(await ask(token, "@a")).toBeInstanceOf(Error);
    expect(await settle(api.requestJoin(token, "Wandervogel", null as never))).toBeInstanceOf(Error);
    expect(survival().links![0].used).toBe(0);
    expect(survival().requests).toHaveLength(3);
    expect(await ask(token, "Wandervogel")).toEqual({ answer: expect.any(String) });
  }
});

test("two sends for the last use make one, and a ban or an end during the send counts", async () => {
  for (const direct of [false, true]) {
    const { api, survival, make, ask, settle } = setup();
    const last = await make({ direct });
    const both = await Promise.all([ask(last.token, "Wandervogel"), ask(last.token, "Zugvogel")]);
    expect(both).toEqual([{ answer: expect.any(String) }, "used"]);
    expect([...survival().requests.map((r) => r.name), ...survival().whitelist].filter((name) => name.endsWith("vogel"))).toEqual(["Wandervogel"]);
    const other = await make({ direct });
    const banned = ask(other.token, "Zugvogel");
    await api.ban("survival", "Zugvogel", "");
    expect(await banned).toBe("refused");
    const late = ask(other.token, "Nachtvogel");
    await api.endLink("survival", other.id);
    expect(await late).toBe("expired");
    expect(await settle(api.invite(last.token))).toEqual({ status: "used" });
  }
});

test("a send under way makes nothing once its server is removed or its maker lost the right", async () => {
  for (const direct of [false, true]) {
    const { api, hands, survival, make, ask, settle, admin } = setup();
    as("mira");
    const theirs = await make({ direct });
    admin();
    const elsewhere = await make({ direct }, "creative");
    const lists = () => JSON.stringify([survival().requests, survival().whitelist]);
    const before = lists();
    const sends = [ask(theirs.token, "Wandervogel"), ask(elsewhere.token, "Zugvogel")];
    void api.changeAccount("a2", { admin: false, servers: { survival: "helper" } });
    void api.removeServer("creative");
    expect(await Promise.all(sends)).toEqual(["expired", "expired"]);
    expect([lists() === before, hands.servers().length]).toEqual([true, 2]);
    // Not a name, not a token.
    for (const name of [["Wandervogel"], {}, null, 5]) expect(await settle(api.requestJoin(elsewhere.token, name as never, ""))).toBeInstanceOf(Error);
    for (const token of ["__proto__", ["demo"], {}, null]) expect([await settle(api.invite(token as never)), await settle(api.joinAnswer(token as never))]).toEqual([{ status: "expired" }, null]);
  }
});

test("ended, over, unknown and of a server that is gone are one answer without a name", async () => {
  const { api, hands, survival, make, ask, settle } = setup();
  const closed = { status: "expired" };
  const events: ServerEvent[] = [];
  const stop = api.connect((event) => events.push(event));
  const ended = await make();
  await api.endLink("survival", ended.id);
  // Someone else was faster: nothing happens twice.
  await api.endLink("survival", ended.id);
  await api.endLink("survival", "constructor");
  expect((await api.activity({})).entries.map(({ kind }) => kind).slice(0, 3)).toEqual(["linkEnded", "linkMade", "crashed"]);
  const short = await make({ lasts: HOUR });
  const long = await make({ lasts: 30 * DAY });
  // The first one there.
  await make({ lasts: HOUR }, "creative");
  await vi.advanceTimersByTimeAsync(HOUR - 3500);
  expect(hands.servers()[1].links).toHaveLength(1);
  expect(survival().links!.map(({ id }) => id)).toEqual([long.id, short.id, "l1", "l2"]);
  events.length = 0;
  await vi.advanceTimersByTimeAsync(3500);
  // It leaves by itself, and every open page hears it.
  expect(survival().links!.map(({ id }) => id)).toEqual([long.id, "l1", "l2"]);
  expect(events.findLast((e) => e.type === "server" && e.server.id === "survival")).toMatchObject({ server: { links: [{ id: long.id }, { id: "l1" }, { id: "l2" }] } });
  expect(hands.servers()[1].links).toEqual([]);
  stop();
  const elsewhere = await make({}, "creative");
  as(JSON.stringify({ name: "admin", admin: true, typedAt: Date.now() }));
  await api.removeServer("creative");
  for (const token of ["nope", "constructor", ended.token, short.token, elsewhere.token]) {
    expect([token, await settle(api.invite(token))]).toEqual([token, closed]);
    expect([token, await ask(token, "Wandervogel")]).toEqual([token, "expired"]);
  }
  vi.setSystemTime(Date.now() + 30 * DAY);
  expect(await settle(api.invite(long.token))).toEqual(closed);
  hands.end();
});

test("it works without a bot and with /whitelist off, and another Discord server ends only the Discord links", async () => {
  const { api, hands, make, ask, settle } = setup();
  const { token } = await make({ uses: 3 });
  hands.invites.set("theirs", { server: "survival", discord: "wanda.w", until: 0, used: false });
  expect(await settle(api.saveSettings("survival", { discord: { guild: null } }))).not.toBeInstanceOf(Error);
  expect(await settle(api.invite("theirs"))).toEqual({ status: "expired" });
  expect(hands.invites.has("theirs")).toBe(false);
  expect(await ask(token, "Wandervogel")).toEqual({ answer: expect.any(String) });
  hands.showBot("none");
  expect(await ask(token, "Zugvogel")).toEqual({ answer: expect.any(String) });
});

test("a password set by an admin ends the links of that account, a role alone does not", async () => {
  const { api, survival, make, ask, settle, admin } = setup();
  as("mira");
  const theirs = await make({ direct: true });
  admin();
  await make();
  await settle(api.changeAccount("a2", { servers: { creative: "helper" } }));
  expect(survival().links!.map(({ by }) => by)).toEqual(["admin", "mira", "mira", "admin"]);
  await settle(api.changeAccount("a2", { password: "a brand new one" }));
  expect(survival().links!.map(({ by }) => by)).toEqual(["admin", "admin"]);
  expect(await ask(theirs.token, "Wandervogel")).toBe("expired");
  expect(survival().whitelist).not.toContain("Wandervogel");
});

test("a direct link closes the open requests of that name", async () => {
  const { survival, make, ask } = setup();
  const { token } = await make({ direct: true });
  await ask(token, "moosbart");
  expect(survival().requests.map((r) => r.id)).toEqual(["r1", "r2"]);
  expect(survival().whitelist[0]).toBe("moosbart");
});

test("whoever loses the right loses their links there, for good", async () => {
  const { api, hands, survival, make, ask, settle, admin } = setup();
  const links = () => hands.servers().map((s) => s.links!.map(({ by }) => by));
  const change = async (id: string, servers: Record<string, "moderator" | "helper" | null>, isAdmin = false) => {
    admin();
    expect(await settle(api.changeAccount(id, { admin: isAdmin, servers }))).toBeUndefined();
  };
  as("mira");
  const theirs = await make();
  await make({}, "creative");
  admin();
  await make();
  expect(links()).toEqual([["admin", "mira", "mira", "admin"], ["mira"], []]);
  // Still allowed on the other one.
  await change("a2", { survival: "helper", creative: "moderator" });
  expect(links()).toEqual([["admin", "admin"], ["mira"], []]);
  expect(await ask(theirs.token, "Wandervogel")).toBe("expired");
  await change("a2", { survival: "moderator", creative: "moderator" });
  expect(links()).toEqual([["admin", "admin"], ["mira"], []]);
  expect(await ask(theirs.token, "Wandervogel")).toBe("expired");
  // More rights take nothing away.
  await change("a2", {}, true);
  expect(links()).toEqual([["admin", "admin"], ["mira"], []]);
  await change("a2", { survival: null, creative: null });
  expect(links()).toEqual([["admin", "admin"], [], []]);

  await change("a3", { survival: "moderator" });
  as("jonas");
  await make();
  expect(survival().links!).toHaveLength(3);
  admin();
  await settle(api.removeAccount("a3"));
  expect(links()).toEqual([["admin", "admin"], [], []]);

  // The dev tools put an account back as it was.
  hands.restoreAccount("jonas");
  admin();
  await change("a3", { survival: "moderator" });
  as("jonas");
  await make();
  hands.restoreAccount("jonas");
  expect(links()).toEqual([["admin", "admin"], [], []]);
});

test("a helper sees and does nothing with links, nor does anyone without a session or role", async () => {
  const { api, hands, survival, settle } = setup();
  for (const [name, id] of [["jonas", "survival"], ["jonas", "creative"], ["mira", "modded"], ["", "survival"]]) {
    as(name);
    const events: ServerEvent[] = [];
    const stop = api.connect((event) => events.push(event));
    hands.makeLink("survival", USUAL_LINK);
    stop();
    if (name === "jonas") expect(events.flatMap((e) => (e.type === "server" ? e.server.links : []))).toEqual([]);
    expect(await settle(api.makeLink(id, USUAL_LINK)), name).toBeInstanceOf(Error);
    expect(await settle(api.endLink(id, "l1")), name).toBeInstanceOf(Error);
  }
  expect(survival().links!.at(-2)).toMatchObject({ id: "l1", used: 1 });
  as("mira");
  const events: ServerEvent[] = [];
  api.connect((event) => events.push(event));
  expect(events.find((e) => e.type === "server" && e.server.id === "survival")).toMatchObject({ server: { links: { length: 6 } } });
});

test("a right that is gone during the call makes no link", async () => {
  const { api, survival, settle } = setup();
  as("mira");
  const made = api.makeLink("survival", USUAL_LINK);
  as("jonas");
  expect(await settle(made)).toEqual(new Error("Not allowed"));
  expect(survival().links!).toHaveLength(2);
});

test("with 100 open requests a link can be tried later, a direct one still works, and Discord people replace their own", async () => {
  const { api, hands, survival, make, ask } = setup();
  const [asks, direct] = [await make(), await make({ direct: true })];
  const many = Array.from({ length: MAX_REQUESTS - 1 }, (_, i) => ({ id: `m${i}`, name: `Spatz${i}`, discord: null, at: Date.now() }));
  hands.change("survival", { requests: [{ id: "own", name: "Old", discord: "wanda.w", at: Date.now() }, ...many] });
  expect(await ask(asks.token, "Wandervogel")).toBe("later");
  expect(survival().links!.map(({ used }) => used)).toEqual([0, 0, 1, 12]);
  expect(await ask("demo", "Zugvogel")).toBe("sent");
  expect(survival().requests).toHaveLength(MAX_REQUESTS);
  hands.invites.set("other", { server: "survival", discord: "ben.b", until: 0, used: false });
  expect(await ask("other", "Nachtvogel")).toBe("later");
  expect(await ask(direct.token, "Nachtvogel")).toEqual({ answer: expect.any(String) });
  await api.answerRequest("survival", "m1", false);
  expect(await ask(asks.token, "Wandervogel")).toEqual({ answer: expect.any(String) });
});

test("the answer page follows the request, and has the address only once they are in", async () => {
  const { api, hands, survival, make, ask, answerOf, settle } = setup();
  const { token } = await make({ uses: 50 });
  const idOf = (name: string) => survival().requests.find((r) => r.name === name)!.id;
  const [yes, no, byHand, out] = [await answerOf(token, "Wandervogel"), await answerOf(token, "Zugvogel"), await answerOf(token, "Nachtvogel"), await answerOf(token, "Spottvogel")];
  const all = { server: "Survival", accent: null, icon: SAMPLE_ICON, look: { background: null, form: "side" } };
  expect(await yes()).toEqual({ ...all, status: "waiting", player: "Wandervogel", sent: { en: "", de: "" } });
  hands.maintain("survival");
  await api.answerRequest("survival", idOf("Wandervogel"), true);
  await api.answerRequest("survival", idOf("Zugvogel"), false);
  await api.allow("survival", "nachtvogel");
  await api.ban("survival", "Spottvogel", "", HOUR);
  expect(await yes()).toEqual({ ...all, status: "accepted", player: "Wandervogel", maintenance: true, address: "survival.example.org" });
  for (const [look, player] of [[no, "Zugvogel"], [out, "Spottvogel"]] as const) expect(await look()).toEqual({ ...all, status: "declined", player });
  expect(await byHand()).toMatchObject({ status: "accepted", player: "Nachtvogel" });

  // No longer true: the same answer as for one nobody knows.
  await api.disallow("survival", "Wandervogel");
  expect(await yes()).toBeNull();
  await api.ban("survival", "Nachtvogel", "", HOUR);
  expect(await byHand()).toBeNull();
  expect(await settle(api.joinAnswer("constructor"))).toBeNull();
  expect(await settle(api.joinAnswer(token))).toBeNull();

  const direct = await make({ direct: true });
  const at = await answerOf(direct.token, "Singvogel");
  expect(await at()).toMatchObject({ status: "accepted", address: "survival.example.org" });
  stranger();
  expect(await at()).toMatchObject({ status: "accepted" });
  vi.setSystemTime(Date.now() + 30 * DAY - 10_000);
  expect(await at()).toMatchObject({ status: "accepted" });
  await vi.advanceTimersByTimeAsync(10_000);
  expect(await at()).toBeNull();
  expect(await no()).toBeNull();
  expect(await ask(direct.token, "Wandervogel")).toBe("expired");
});

test("a server that is gone takes its answers along", async () => {
  const { api, make, answerOf } = setup();
  const { token } = await make({ direct: true }, "creative");
  const at = await answerOf(token, "Wandervogel");
  expect(await at()).toMatchObject({ status: "accepted", server: "Creative" });
  await api.removeServer("creative");
  expect(await at()).toBeNull();
});

test("switched off, open links pause and nobody makes or ends one, requests and answer pages go on", async () => {
  const { api, hands, survival, make, ask, answerOf, settle, admin } = setup();
  const switchTo = async (links: unknown) => {
    admin();
    return settle(api.saveSettings("survival", { join: { links } as never }));
  };
  const [asks, short, direct] = [await make({ uses: 3 }), await make({ lasts: HOUR }), await make({ direct: true })];
  const usedUp = await make();
  const at = await answerOf(asks.token, "Wandervogel");
  await ask(usedUp.token, "Spottvogel");
  as("mira");
  const events: ServerEvent[] = [];
  const stop = api.connect((event) => events.push(event));
  // A send that is on its way when it goes off.
  const late = ask(direct.token, "Zugvogel");
  expect(await switchTo(false)).not.toBeInstanceOf(Error);
  expect([await late, survival().links]).toEqual(["expired", null]);
  // The moderator hears it without asking for the settings.
  expect(events.findLast((e) => e.type === "server" && e.server.id === "survival")).toMatchObject({ server: { links: null } });
  stop();

  for (const token of [asks.token, short.token, direct.token, usedUp.token, "nope", "__proto__"]) {
    expect([token, await settle(api.invite(token))]).toEqual([token, { status: "expired" }]);
    expect([token, await ask(token, "Zugvogel")]).toEqual([token, "expired"]);
  }
  for (const who of ["mira", "admin"]) {
    as(who);
    expect(await settle(api.makeLink("survival", USUAL_LINK))).toEqual(new Error("Invite links are off"));
    expect(await settle(api.endLink("survival", asks.id))).toEqual(new Error("Invite links are off"));
    // Each server has its own switch.
    expect(await settle(api.makeLink("creative", USUAL_LINK))).not.toBeInstanceOf(Error);
  }
  expect(await at()).toMatchObject({ status: "waiting" });
  expect(await settle(api.invite("demo"))).toMatchObject({ status: "open", discord: "wanda.w" });
  as("jonas");
  await api.answerRequest("survival", survival().requests.find((r) => r.name === "Wandervogel")!.id, true);
  expect(await at()).toMatchObject({ status: "accepted" });
  expect(survival().links).toBeNull();

  await vi.advanceTimersByTimeAsync(HOUR);
  for (const wrong of [null, 1, "true", undefined]) expect(await switchTo(wrong)).toBeInstanceOf(Error);
  expect(survival().links).toBeNull();
  await switchTo(true);
  expect(survival().links!.map(({ id }) => id)).toEqual([direct.id, asks.id, "l1", "l2"]);
  expect(await settle(api.invite(short.token))).toEqual({ status: "expired" });
  expect(await settle(api.invite(usedUp.token))).toEqual({ status: "used" });
  expect(await ask(direct.token, "Zugvogel")).toEqual({ answer: expect.any(String) });
  hands.end();
});

test("whoever loses the right while links are off has none when they are on again, and a player never gets the switch", async () => {
  const { api, survival, make, settle, admin } = setup();
  as("mira");
  await make();
  admin();
  const mine = await make();
  expect(Object.keys((await settle(api.invite(mine.token)) as { page: object }).page).toSorted()).toEqual(["look", "note", "texts"]);
  await settle(api.saveSettings("survival", { join: { links: false } }));
  await settle(api.changeAccount("a2", { admin: false, servers: { survival: "helper" } }));
  expect(survival().links).toBeNull();
  await settle(api.saveSettings("survival", { join: { links: true } }));
  expect(survival().links!.map(({ id }) => id)).toEqual([mine.id, "l2"]);
});

test("the status page never tells about links, only about /whitelist while that works", async () => {
  const { api, hands, make, settle } = setup();
  await make();
  await settle(api.saveSettings("survival", { status: { parts: { ...DEFAULT_STATUS_PAGE.parts, join: true } } }));
  expect((await settle(api.status("survival")) as PublicStatus).join).toEqual({ discord: null, whitelist: true });
  hands.showBot("none");
  expect(await settle(api.status("survival"))).not.toHaveProperty("join");
});

test("a link that needs a note refuses one without, and works after it", async () => {
  const { survival, make, ask } = setup();
  const { id, token } = await make({ note: "required" });
  const before = survival().requests.length;
  for (const nothing of ["", "   ", "\n\r\n", "\u0007\t", "\u200b\u3164"]) expect(await ask(token, "Wandervogel", nothing)).toBe("note");
  for (const name of ["mossfox", "XX_Griefer_xx"]) expect(await ask(token, name)).toBe("note");
  expect([survival().links![0], survival().requests.length]).toMatchObject([{ id, used: 0, note: "required" }, before]);
  expect(await ask(token, "Wandervogel", " Hi\n")).toEqual({ answer: expect.any(String) });
  expect(survival().requests[0]).toMatchObject({ name: "Wandervogel", note: "Hi" });
});

test("a link keeps its own value when the server's changes, a direct one never has a note", async () => {
  const { api, survival, make, ask, settle } = setup();
  const links = [await make({ note: "off" }), await make({ note: "optional" }), await make({ note: "required" }), await make({ direct: true })];
  for (const note of ["required", "off"] as const) {
    await settle(api.saveSettings("survival", { join: { note } }));
    expect(survival().joinNote).toBe(note);
    expect(await Promise.all(links.map(async ({ token }) => (await settle(api.invite(token)) as { page: { note: string } }).page.note))).toEqual(["off", "optional", "required", "off"]);
  }
  await settle(api.saveSettings("survival", { join: { note: "required" } }));
  expect([await ask(links[0].token, "Wandervogel", "Hi"), await ask(links[1].token, "Zugvogel"), await ask(links[3].token, "Nachtvogel", "Hi")]).toEqual(Array(3).fill({ answer: expect.any(String) }));
  expect(survival().requests.slice(0, 2).map(({ name, note }) => [name, note])).toEqual([["Zugvogel", undefined], ["Wandervogel", undefined]]);
  // One that is over, used up or unknown tells nothing of it.
  await api.endLink("survival", links[2].id);
  for (const token of [links[0].token, links[2].token, "nope"]) expect([Object.keys(await settle(api.invite(token))), await ask(token, "Singvogel")]).toEqual([["status"], token === links[0].token ? "used" : "expired"]);
});

test("whoever makes links hears the server's value at once, a helper never", async () => {
  const { api, admin, settle } = setup();
  const heard: Record<string, unknown> = {};
  for (const name of ["mira", "jonas"]) {
    as(name);
    api.connect((event) => event.type === "server" && event.server.id === "survival" && (heard[name] = event.server.joinNote));
  }
  expect(heard).toEqual({ mira: "optional", jonas: null });
  admin();
  await settle(api.saveSettings("survival", { join: { note: "required" } }));
  expect(heard).toEqual({ mira: "required", jonas: null });
});
