import { once } from "node:events";
import type { ServerResponse } from "node:http";
import { connect, type AddressInfo } from "node:net";
import { expect, onTestFinished, test } from "vitest";
import { BOT_LIMITS, type BotGuild } from "../../../shared/bot.ts";
import type { Db } from "../db.ts";
import { openDb } from "../db.ts";
import { BOT_SECRET, testParts } from "../testParts.ts";
import { buildDoor, REPORT_PAUSE } from "./door.ts";

const headers = { authorization: `Bearer ${BOT_SECRET}` };
const id = (n: number) => String(n).padStart(18, "1");
const guild = (what: Partial<BotGuild> = {}): BotGuild => ({
  id: id(1),
  name: "Mossfox & Friends",
  mayBan: true,
  mayGiveRoles: false,
  channels: [{ id: id(2), name: "general", category: "Talk", open: true }, { id: id(3), name: "team", category: null, open: false }],
  roles: [{ id: id(4), name: "Member", canGive: true, power: false }],
  ...what,
});
const online = (what: object = {}) => ({ tokenSetAt: 1000, state: "online", name: "Specula", applicationId: id(9), guilds: [guild()], away: [], ...what });

/** A door with a token that was stored at 1000. ask sends a report, put one after the pause is over. connect opens the stream of the bot. */
function filled(db: Db = openDb(":memory:"), token: string | null = "a.bot.token") {
  const time = { now: 1000, steady: 0 };
  const parts = testParts({ db, clock: () => time.now, steady: () => time.steady, config: { botSecret: BOT_SECRET } });
  const door = buildDoor(parts)!;
  onTestFinished(() => door.close());
  const set = (token: string) => parts.sessions.change(() => parts.bot.setToken(token));
  if (token) set(token);
  const ask = async (payload: object | string) => {
    const { statusCode, body } = await door.inject({ method: "PUT", url: "/state", headers: { ...headers, "content-type": "application/json" }, payload });
    return [statusCode, body && JSON.parse(body)];
  };
  const put = async (payload: object | string) => {
    time.steady += REPORT_PAUSE;
    const [status, body] = await ask(payload);
    return [status, body && body.error];
  };
  const connect = () => parts.bot.open({ destroy() {}, writableEnded: false, req: { socket: { destroyed: false } } } as unknown as ServerResponse);
  return { parts, door, db, time, set, ask, put, connect, seen: parts.bot.seen };
}
const OK = [204, ""];
const INVALID = [400, "invalid"];
const NEVER = { tokenSetAt: 1000, name: null, applicationId: null, isPublic: null, guilds: [] };
const SEEN = { tokenSetAt: 1000, name: "Specula", applicationId: id(9), isPublic: null, guilds: [guild()] };

test("the bot is offline without a stream, starting until it reports, then what it says", async () => {
  const { put, connect, seen } = filled();
  expect(seen()).toEqual({ ...NEVER, state: "offline" });
  connect();
  expect(seen()).toEqual({ ...NEVER, state: "starting" });
  expect(await put(online())).toEqual(OK);
  expect(seen()).toEqual({ ...SEEN, state: "online" });
  // What was seen stays.
  for (const state of ["starting", "refused"]) {
    expect(await put({ tokenSetAt: 1000, state })).toEqual(OK);
    expect(seen()).toEqual({ ...SEEN, state });
  }
  // A new stream has said nothing yet.
  await put(online());
  connect();
  expect(seen()).toEqual({ ...SEEN, state: "starting" });
});

test("without a stream it is offline whatever it reports, and after a restart its Discord servers are still there", async () => {
  const { db, put, seen } = filled();
  expect(await put(online())).toEqual(OK);
  expect(seen()).toEqual({ ...SEEN, state: "offline" });
  expect(filled(db, null).seen()).toEqual({ ...SEEN, state: "offline" });
});

test("another token forgets the old bot, a late report of it counts for nothing, and without one there is no bot", async () => {
  const { db, time, set, put, connect, seen } = filled();
  connect();
  await put(online());
  time.now = 2000;
  set("another.bot.token");
  const fresh = { ...NEVER, tokenSetAt: 2000, state: "starting" };
  expect(seen()).toEqual(fresh);
  for (const late of [online(), { tokenSetAt: 1000, state: "refused" }]) expect(await put(late)).toEqual([409, "oldToken"]);
  expect(seen()).toEqual(fresh);
  expect(await put(online({ tokenSetAt: 2000, guilds: [] }))).toEqual(OK);
  expect(seen()).toMatchObject({ state: "online", name: "Specula", guilds: [] });

  // As cli/forget-secrets.ts does it.
  db.exec("DELETE FROM secrets");
  expect(seen()).toBeNull();
  expect(await put(online({ tokenSetAt: 2000 }))).toEqual([409, "oldToken"]);
  expect(seen()).toBeNull();
});

test("whether everyone can add the bot stays until it says otherwise or there is another token", async () => {
  const { time, set, put, connect, seen } = filled();
  connect();
  const says = async (what: object) => [await put(online(what)), seen()!.isPublic];
  // An older bot says nothing of it.
  expect(await says({})).toEqual([OK, null]);
  expect(await says({ isPublic: true })).toEqual([OK, true]);
  for (const nothing of [{}, { isPublic: null }]) expect(await says(nothing)).toEqual([OK, true]);
  expect([await put({ tokenSetAt: 1000, state: "starting" }), seen()]).toEqual([OK, { ...SEEN, isPublic: true, state: "starting" }]);
  connect();
  expect(seen()!.isPublic).toBe(true);
  expect(await says({ isPublic: false })).toEqual([OK, false]);
  await says({ isPublic: true });
  time.now = 2000;
  set("another.bot.token");
  expect(seen()!.isPublic).toBeNull();
  // A late one about the old token, and the new one before Discord told it.
  expect([await says({ isPublic: true }), await says({ tokenSetAt: 2000, isPublic: null })]).toEqual([[[409, "oldToken"], null], [OK, null]]);
  expect(await says({ tokenSetAt: 2000, isPublic: false })).toEqual([OK, false]);
});

test("a Discord server with an outage stays as it was last seen, one that is gone does not", async () => {
  const { time, set, ask, put, seen } = filled();
  const names = () => seen()!.guilds.map(({ name }) => name);
  const [one, two, three] = [1, 2, 3].map((n) => guild({ id: id(100 * n), name: `Discord server ${n}`, channels: [{ id: id(100 * n + 1), name: "general", category: null, open: true }], roles: [] }));
  await put(online({ guilds: [one, two, three] }));
  // One it was never told of says nothing.
  expect(await put(online({ guilds: [three], away: [one.id, id(400)] }))).toEqual(OK);
  expect(seen()!.guilds).toEqual([three, one]);
  // It reads all that is saved, so the next one waits long.
  expect(await ask(online())).toEqual(wait(REPORT_PAUSE));
  expect(await put(online({ guilds: [one, two], away: [three.id] }))).toEqual(OK);
  expect(names()).toEqual(["Discord server 1", "Discord server 2", "Discord server 3"]);
  expect(await put(online({ guilds: [one], away: [one.id] }))).toEqual(INVALID);
  expect(names()).toHaveLength(3);
  // Another token is another bot.
  time.now = 2000;
  set("another.bot.token");
  expect(await put(online({ tokenSetAt: 2000, guilds: [], away: [one.id] }))).toEqual(OK);
  expect(names()).toEqual([]);
});

test("what stays of outages does not add up", async () => {
  const { put, seen } = filled();
  const name = "\u{1F98A}".repeat(100);
  // 8 of them are nearly one full report.
  const all = many(48, (n) => guild({ id: id(100 + n), channels: many(BOT_LIMITS.channels, (c) => ({ ...channel, id: String(10n ** 19n + BigInt(1000 * n + c)), name, category: name })), roles: [] }));
  for (let n = 0; n < 48; n += 8) expect(await put(online({ guilds: all.slice(n, n + 8), away: all.slice(0, n).map(({ id }) => id) }))).toEqual(OK);
  expect(Buffer.byteLength(JSON.stringify(seen()!.guilds))).toBeLessThanOrEqual(2 * BOT_LIMITS.report);
}, 20_000);

const [channel] = guild().channels;
const [role] = guild().roles;
const many = <T,>(count: number, make: (n: number) => T) => Array.from({ length: count }, (_, n) => make(n));
test.each<[string, object | string]>([
  ["no body", "null"],
  ["broken JSON", '{"state":'],
  ["a list", []],
  ["another state", { tokenSetAt: 1000, state: "offline" }],
  ["no tokenSetAt", { state: "starting" }],
  ["tokenSetAt as text", { tokenSetAt: "1000", state: "starting" }],
  ["online with nothing else", { tokenSetAt: 1000, state: "online" }],
  ["Discord servers while it starts", { ...online(), state: "starting" }],
  ["an unknown field", online({ token: "x" })],
  ["a prototype", JSON.stringify(online()).replace("{", '{"__proto__":{"a":1},')],
  ["no name", online({ name: null })],
  ...["", "1".repeat(16), "1".repeat(21), "a".repeat(18), `${id(1)}\n`, ` ${id(1)}`, `-${id(1)}`, "\u0661".repeat(18), 1234567890, null].flatMap((id): [string, object][] => [
    [`${JSON.stringify(id)} as application`, online({ applicationId: id })],
    [`${JSON.stringify(id)} as Discord server`, online({ guilds: [{ ...guild(), id }] })],
    [`${JSON.stringify(id)} as channel`, online({ guilds: [{ ...guild(), channels: [{ ...channel, id }] }] })],
    [`${JSON.stringify(id)} as role`, online({ guilds: [{ ...guild(), roles: [{ ...role, id }] }] })],
  ]),
  ...["true", 1, [true], {}].map((isPublic): [string, object] => [`${JSON.stringify(isPublic)} as whether everyone can add it`, online({ isPublic })]),
  ["whether everyone can add it while it starts", { tokenSetAt: 1000, state: "starting", isPublic: true }],
  ["outages as text", online({ away: id(1) })],
  ["an outage that is no id", online({ away: ["1"] })],
  ["too many outages", online({ away: many(BOT_LIMITS.guilds + 1, (n) => id(100 + n)) })],
  ["servers of its own", online({ guilds: [{ ...guild(), servers: ["survival"] }] })],
  ["an unknown field of a channel", online({ guilds: [guild({ channels: [{ ...channel, topic: "x" } as never] })] })],
  ["an unknown field of a role", online({ guilds: [guild({ roles: [{ ...role, color: 1 } as never] })] })],
  ["a right as text", online({ guilds: [{ ...guild(), mayBan: "yes" }] })],
  ["one Discord server twice", online({ guilds: [guild(), guild({ channels: [], roles: [] })] })],
  ["one channel twice", online({ guilds: [guild({ channels: [channel, { ...channel, name: "other" }] })] })],
  ["one channel in two Discord servers", online({ guilds: [guild(), guild({ id: id(5), roles: [] })] })],
  ["one role twice", online({ guilds: [guild({ roles: [role, role] })] })],
  ["too many Discord servers", online({ guilds: many(BOT_LIMITS.guilds + 1, (n) => guild({ id: id(100 + n), channels: [], roles: [] })) })],
  ["too many channels", online({ guilds: [guild({ channels: many(BOT_LIMITS.channels + 1, (n) => ({ ...channel, id: id(1000 + n) })) })] })],
  ["too many roles", online({ guilds: [guild({ roles: many(BOT_LIMITS.roles + 1, (n) => ({ ...role, id: id(1000 + n) })) })] })],
])("%s is refused and changes nothing", async (_, body) => {
  const { put, connect, seen } = filled();
  connect();
  await put(online());
  expect(await put(body)).toEqual(INVALID);
  expect(seen()).toEqual({ ...SEEN, state: "online" });
});

test("names are one line and as long as Discord has them", async () => {
  const { put, seen } = filled();
  const long = `  a\n\u0000\u2028b\t${"\u{1F98A}".repeat(150)}`;
  await put(online({ name: long, guilds: [guild({ name: long, channels: [{ ...channel, name: long, category: long }], roles: [{ ...role, name: long }] })] }));
  const cut = (max: number) => `a b ${"\u{1F98A}".repeat(max - 4)}`;
  expect(seen()).toMatchObject({ name: cut(32), guilds: [{ name: cut(100), channels: [{ name: cut(100), category: cut(100) }], roles: [{ name: cut(100) }] }] });
});

test("full lists with usual names fit, a larger body does not", async () => {
  const { put, seen } = filled();
  const name = "a-channel-of-20-long";
  const ids = { now: 0 };
  const next = () => String(10n ** 19n + BigInt(ids.now++));
  const full = online({
    guilds: many(BOT_LIMITS.guilds, () => ({
      id: next(),
      name,
      mayBan: false,
      mayGiveRoles: false,
      channels: many(BOT_LIMITS.channels, () => ({ id: next(), name, category: name, open: false })),
      roles: many(BOT_LIMITS.roles, () => ({ id: next(), name, canGive: false, power: false })),
    })),
  });
  expect(await put(full)).toEqual(OK);
  expect(seen()!.guilds).toEqual(full.guilds);
  expect(await put(`"${"x".repeat(BOT_LIMITS.report)}"`)).toEqual([413, "invalid"]);
}, 20_000);

const wait = (waitFor: number) => [429, { error: "wait", waitFor }];
test("after a refused report the next ones wait, whatever is in them, and a good one counts again", async () => {
  const { time, ask } = filled();
  const wrong: [string, object | string, number][] = [
    ["broken", "{", 400],
    ["empty", "", 400],
    ["a prototype", '{"__proto__":1}', 400],
    ["another shape", {}, 400],
    ["one Discord server twice", online({ guilds: [guild(), guild({ channels: [], roles: [] })] }), 400],
    ["too large", "x".repeat(BOT_LIMITS.report + 1), 413],
  ];
  for (const [what, body, status] of wrong) {
    expect([what, await ask(body)]).toEqual([what, [status, { error: "invalid" }]]);
    expect([what, await ask(online())]).toEqual([what, wait(REPORT_PAUSE)]);
    time.steady += REPORT_PAUSE - 1;
    // Those that wait do not make it longer.
    expect([what, await ask("{"), await ask(online())]).toEqual([what, wait(1), wait(1)]);
    time.steady += 1;
    expect([what, await ask(online())]).toEqual([what, OK]);
    time.steady += 5;
  }
});

test("a report that is not refused makes the next one wait too, by its size", async () => {
  const { time, ask } = filled();
  // Slow to read, although only the last guilds count.
  const twice = (tokenSetAt: number, bytes: number) => {
    const text = `{"guilds":[],${JSON.stringify(online({ tokenSetAt, guilds: [] })).slice(1)}`;
    const half = (bytes - text.length) / 2;
    return text.replace("[]", `[${"[".repeat(half)}${"]".repeat(half)}]`);
  };
  for (const [tokenSetAt, answer] of [[1000, OK], [999, [409, { error: "oldToken" }]]] as const) {
    expect(await ask(twice(tokenSetAt, BOT_LIMITS.report))).toEqual(answer);
    expect(await ask(online())).toEqual(wait(REPORT_PAUSE));
    time.steady += REPORT_PAUSE;
    expect(await ask(twice(tokenSetAt, BOT_LIMITS.report / 4))).toEqual(answer);
    expect(await ask(online())).toEqual(wait(REPORT_PAUSE / 4));
    time.steady += REPORT_PAUSE / 4;
  }
  // A usual one is over before the bot has another.
  expect(await ask(online())).toEqual(OK);
  expect(await ask(online())).toEqual(wait(2));
});

test("a report that waits is answered before its body is read, also one that comes at once with a refused one", async () => {
  const { door, time, ask } = filled();
  await door.listen({ port: 0, host: "127.0.0.1" });
  const { port } = door.server.address() as AddressInfo;
  const text = JSON.stringify(online());
  const send = (body: string, length = body.length) => {
    const it = { got: "" };
    const socket = connect(port, "127.0.0.1", () => socket.write(`PUT /state HTTP/1.1\r\nHost: x\r\nAuthorization: ${headers.authorization}\r\nContent-Type: application/json\r\nContent-Length: ${length}\r\n\r\n${body}`));
    socket.on("error", () => {}).on("data", (data) => (it.got += data));
    onTestFinished(() => void socket.destroy());
    return it;
  };
  const [wrong, along] = [send("{"), send("{")];
  await expect.poll(() => [wrong.got.slice(9, 12), along.got.slice(9, 12)].sort()).toEqual(["400", "429"]);
  const never = send(text.slice(0, 9), text.length);
  await expect.poll(() => never.got).toMatch(/^HTTP\/1.1 429 .*"waitFor":10000/s);
  time.steady += REPORT_PAUSE;
  // How large it is, nobody knows before.
  const socket = connect(port, "127.0.0.1", () => socket.write(`PUT /state HTTP/1.1\r\nHost: x\r\nAuthorization: ${headers.authorization}\r\nContent-Type: application/json\r\nTransfer-Encoding: chunked\r\n\r\n${text.length.toString(16)}\r\n${text}\r\n0\r\n\r\n`));
  onTestFinished(() => void socket.destroy());
  expect(String(await once(socket, "data"))).toMatch(/^HTTP\/1.1 204 /);
  expect(await ask(text)).toEqual(wait(REPORT_PAUSE));
});

test("of reports that one connection sends without waiting for an answer only the first is read", async () => {
  const { door, time, ask } = filled();
  await door.listen({ port: 0, host: "127.0.0.1" });
  const text = JSON.stringify(online({ tokenSetAt: 999 }));
  const whole = `PUT /state HTTP/1.1\r\nHost: x\r\nAuthorization: ${headers.authorization}\r\nContent-Type: application/json\r\nContent-Length: ${text.length}\r\n\r\n${text}`;
  let got = "";
  const socket = connect((door.server.address() as AddressInfo).port, "127.0.0.1", () => socket.write(whole.slice(0, -9)));
  socket.on("data", (part) => (got += part));
  onTestFinished(() => void socket.destroy());
  await once(door.server, "request");
  // The end of each comes together with the start of the next.
  for (let n = 0; n < 3; n++) {
    await new Promise((resolve) => setTimeout(resolve, 50));
    socket.write(whole.slice(-9) + whole.slice(0, -9));
  }
  await expect.poll(() => got.match(/HTTP\/1.1 \d+/g)?.length).toBeGreaterThan(1);
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect([got.match(/HTTP\/1.1 409/g)?.length, got.match(/HTTP\/1.1 429/g)?.length]).toEqual([1, expect.any(Number)]);
  expect(await ask(online())).toEqual(wait(REPORT_PAUSE));
  time.steady += REPORT_PAUSE;
  expect(await ask(online())).toEqual(OK);
});

test("a report that never came whole makes none wait", async () => {
  const { door, ask } = filled();
  await door.listen({ port: 0, host: "127.0.0.1" });
  const socket = connect((door.server.address() as AddressInfo).port, "127.0.0.1", () => socket.write(`PUT /state HTTP/1.1\r\nHost: x\r\nAuthorization: ${headers.authorization}\r\nContent-Type: application/json\r\nContent-Length: 900\r\n\r\n{`));
  const [request] = await once(door.server, "request");
  socket.destroy();
  await expect.poll(() => request.closed).toBe(true);
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(await ask(online())).toEqual(OK);
});

test("only one body is kept while it comes: a newer report ends the older, and one that came whole keeps its connection", async () => {
  const { door, time, seen } = filled();
  await door.listen({ port: 0, host: "127.0.0.1" });
  const { port } = door.server.address() as AddressInfo;
  const text = JSON.stringify(online());
  const head = `PUT /state HTTP/1.1\r\nHost: x\r\nAuthorization: ${headers.authorization}\r\nContent-Type: application/json\r\nContent-Length: ${text.length}\r\n\r\n`;
  const open = () => {
    const socket = connect(port, "127.0.0.1").on("error", () => {});
    onTestFinished(() => void socket.destroy());
    const it = { socket, got: "", over: false };
    socket.on("data", (data) => (it.got += data)).on("close", () => (it.over = true));
    return it;
  };
  const half = open();
  half.socket.write(head + text.slice(0, 50));
  await once(door.server, "request");
  // Whoever may not report ends none.
  for (const more of [{ authorization: "" }, { origin: "null" }]) await door.inject({ method: "PUT", url: "/state", headers: { ...headers, ...more }, payload: text });
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(half.over).toBe(false);
  const whole = open();
  whole.socket.write(head + text);
  await expect.poll(() => [half.over, half.got, whole.got.match(/204 No Content/g)?.length]).toEqual([true, "", 1]);
  time.steady += REPORT_PAUSE;
  whole.socket.write(head + text);
  await expect.poll(() => whole.got.match(/204 No Content/g)?.length).toBe(2);
  expect([whole.over, seen()?.name]).toEqual([false, "Specula"]);
});
