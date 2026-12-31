import { once } from "node:events";
import type { ServerResponse } from "node:http";
import { connect, type AddressInfo } from "node:net";
import { expect, onTestFinished, test } from "vitest";
import { BOT_LIMITS, type BotGuild } from "../../../shared/bot.ts";
import type { Db } from "../db.ts";
import { openDb } from "../db.ts";
import { BOT_SECRET, testParts } from "../testParts.ts";
import { buildDoor } from "./door.ts";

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
const online = (what: object = {}) => ({ tokenSetAt: 1000, state: "online", name: "Specula", applicationId: id(9), guilds: [guild()], ...what });

/** A door with a token that was stored at 1000. connect opens the stream of the bot. */
function filled(db: Db = openDb(":memory:"), token: string | null = "a.bot.token") {
  const time = { now: 1000 };
  const parts = testParts({ db, clock: () => time.now, config: { botSecret: BOT_SECRET } });
  const door = buildDoor(parts)!;
  onTestFinished(() => door.close());
  const set = (token: string) => parts.sessions.change(() => parts.bot.setToken(token));
  if (token) set(token);
  const put = async (payload: object | string) => {
    const { statusCode, body } = await door.inject({ method: "PUT", url: "/state", headers: { ...headers, "content-type": "application/json" }, payload });
    return [statusCode, body && JSON.parse(body).error];
  };
  const connect = () => parts.bot.open({ destroy() {}, writableEnded: false, req: { socket: { destroyed: false } } } as unknown as ServerResponse);
  return { parts, door, db, time, set, put, connect, seen: parts.bot.seen };
}
const OK = [204, ""];
const INVALID = [400, "invalid"];
const NEVER = { tokenSetAt: 1000, name: null, applicationId: null, guilds: [] };
const SEEN = { tokenSetAt: 1000, name: "Specula", applicationId: id(9), guilds: [guild()] };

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

test("only one body is kept while it comes: a newer report ends the older, and one that came whole keeps its connection", async () => {
  const { door, seen } = filled();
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
  whole.socket.write(head + text);
  await expect.poll(() => whole.got.match(/204 No Content/g)?.length).toBe(2);
  expect([whole.over, seen()?.name]).toEqual([false, "Specula"]);
});
