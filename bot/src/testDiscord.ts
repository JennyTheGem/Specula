import { createHash } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import type { Duplex } from "node:stream";

/** A Discord server as the gateway sends it. */
export type RawGuild = { id: string; name: string; [more: string]: unknown };
export const testId = (n: number) => String(10n ** 17n + BigInt(n));
const BOT = testId(1);
/** One with a channel for everyone, a role for players, and the bot, which may do everything. */
export const testGuild = (n: number, more: object = {}): RawGuild => {
  const role = (id: string, name: string, position: number, permissions: bigint, managed = false) => ({ id, name, position, permissions: String(permissions), managed, hoist: false, mentionable: false, color: 0 });
  const id = testId(1000 * n);
  return {
    id,
    unavailable: false,
    name: `Discord server ${n}`,
    joined_at: new Date(1000 * n).toISOString(),
    owner_id: testId(9),
    roles: [role(id, "@everyone", 0, 3072n), role(testId(1000 * n + 1), "Player", 1, 0n), role(testId(1000 * n + 2), "Specula", 2, 8n, true)],
    channels: [{ id: testId(1000 * n + 3), name: "general", type: 0, position: 0, parent_id: null, permission_overwrites: [] }],
    members: [{ user: { id: BOT, username: "Specula" }, roles: [testId(1000 * n + 2)], joined_at: new Date(1000 * n).toISOString() }],
    ...more,
  };
};

const frame = (kind: number, body: Buffer) => {
  const { length } = body;
  const head = Buffer.alloc(length < 126 ? 2 : length < 65536 ? 4 : 10);
  head[0] = 0x80 | kind;
  if (length < 126) head[1] = length;
  else if (length < 65536) {
    head[1] = 126;
    head.writeUInt16BE(length, 2);
  } else {
    head[1] = 127;
    head.writeBigUInt64BE(BigInt(length), 2);
  }
  return Buffer.concat([head, body]);
};
/** Takes every whole frame of a client out of bytes, and gives back what is left. */
function readFrames(bytes: Buffer, onFrame: (kind: number, body: Buffer) => void) {
  for (;;) {
    if (bytes.length < 2) return bytes;
    const short = bytes[1] & 127;
    const at = short === 126 ? 4 : short === 127 ? 10 : 2;
    if (bytes.length < at + 4) return bytes;
    const length = short === 126 ? bytes.readUInt16BE(2) : short === 127 ? Number(bytes.readBigUInt64BE(2)) : short;
    if (bytes.length < at + 4 + length) return bytes;
    const mask = bytes.subarray(at, at + 4);
    onFrame(bytes[0] & 15, Buffer.from(bytes.subarray(at + 4, at + 4 + length).map((byte, n) => byte ^ mask[n % 4])));
    bytes = bytes.subarray(at + 4 + length);
  }
}

/** A channel as Discord has it. type: 0 is text, 2 voice, 4 a category. */
export type RawChannel = { id: string; name: string; type: number; position: number; parent_id: string | null; permission_overwrites: { id: string; type: number; allow: string; deny: string }[] };
type Call = { method: string; path: string; body: Partial<RawChannel> | null };
/** retryAfter: in seconds, for a 429, null for one that does not say. global: it counts for every address. */
type Refusal = { status: number; code: number; retryAfter?: number | null; global?: boolean };

type Session = { token: string | null; send(event: string, data: object): void; end(code: number): void };

/** A made up Discord on this computer, http and gateway: just enough for discord.js to log in, hear of changes and lose its connection. */
export async function testDiscord(port = 0) {
  const sessions = new Set<Session>();
  const it = {
    /** The tokens that work, and the Discord servers of each. */
    bots: new Map<string, RawGuild[]>(),
    /** The token of every try, at the http side and at the gateway. */
    asked: [] as string[],
    logins: [] as string[],
    intents: [] as number[],
    goodbyes: 0,
    connections: 0,
    /** Before the answer to the http call, and before the gateway says hello, in ms. */
    slow: 0,
    slowHello: 0,
    /** What the http side answers in place of the address of the gateway. */
    broken: 0,
    /** Only the gateway refuses a wrong token. */
    late: false,
    /** The gateway closes every login with it. */
    closesWith: 0,
    /** It never answers a goodbye. */
    deaf: false,
    /** The application id of a token, when it is not the usual one. */
    applications: new Map<string, string>(),
    /** Every call that makes, changes or deletes something. */
    calls: [] as Call[],
    /** So long the answer to such a call takes, in ms. What it asks for happens before. */
    slowAnswer: 0,
    /** Gives the error that such a call gets, or cut for no answer at all. */
    refuse: (_call: Call): Refusal | "cut" | undefined => undefined,
    channelsOf: (guild: string) => guildOf(guild)!.channels as RawChannel[],
    /** Somebody else makes or deletes a channel. */
    add(guild: string, name: string, type: number, more: Partial<RawChannel> = {}) {
      const channel: RawChannel = { id: testId(1_000_000 + ++made), name, type, position: 0, parent_id: null, permission_overwrites: [], ...more };
      it.channelsOf(guild).push(channel);
      it.send("CHANNEL_CREATE", { ...channel, guild_id: guild });
      return channel;
    },
    remove(id: string) {
      for (const guild of [...it.bots.values()].flat()) {
        const channels = guild.channels as RawChannel[];
        const at = channels.findIndex((channel) => channel.id === id);
        if (at < 0) continue;
        const [gone] = channels.splice(at, 1);
        for (const child of channels.filter(({ parent_id }) => parent_id === id)) it.send("CHANNEL_UPDATE", { ...Object.assign(child, { parent_id: null }), guild_id: guild.id });
        it.send("CHANNEL_DELETE", { ...gone, guild_id: guild.id });
        return true;
      }
      return false;
    },
    /** The tokens that are logged in now. */
    online: () => [...sessions].flatMap(({ token }) => token ?? []),
    send: (event: string, data: object) => sessions.forEach((session) => session.token !== null && session.send(event, data)),
    drop: (code: number) => sessions.forEach((session) => session.end(code)),
    options: { rest: { api: "" } },
    close: () => {
      for (const socket of sockets) socket.destroy();
      server.close();
    },
  };
  const sockets = new Set<Duplex>();
  let made = 0;
  const guildOf = (id: string) => [...it.bots.values()].flat().find((guild) => guild.id === id);
  /** What Discord's docs say about Create Guild Channel and Delete Channel, as far as the bot can run into it. */
  function change(token: string, { method, path, body }: Call): Refusal | (RawChannel & { guild_id: string }) | null {
    const guilds = it.bots.get(token)!;
    const [, id, channel] = /^\/guilds\/(\d+)\/channels$|^\/channels\/(\d+)$/.exec(path) ?? [];
    if (method === "DELETE" && channel) {
      if (!guilds.some((guild) => (guild.channels as RawChannel[]).some((one) => one.id === channel))) return { status: 404, code: 10003 };
      it.remove(channel);
      return null;
    }
    const guild = guilds.find((one) => one.id === id);
    if (method !== "POST" || !guild) return { status: 404, code: 0 };
    const { name = "", type = 0, parent_id = null, permission_overwrites = [] } = body!;
    const channels = it.channelsOf(guild.id);
    const mine = (guild.members as { roles: string[] }[])[0].roles;
    const rights = (guild.roles as { id: string; permissions: string }[]).filter((role) => role.id === guild.id || mine.includes(role.id)).reduce((all, role) => all | BigInt(role.permissions), 0n);
    const may = (right: bigint) => (rights & 8n) !== 0n || (right & ~rights) === 0n;
    if (!may(16n) || !permission_overwrites.every(({ allow, deny }) => may(BigInt(allow) | BigInt(deny)))) return { status: 403, code: 50013 };
    if (channels.length >= 500) return { status: 400, code: 30013 };
    const isFull = parent_id !== null && (!channels.some((one) => one.id === parent_id && one.type === 4) || channels.filter((one) => one.parent_id === parent_id).length >= 50);
    if (isFull || name.length < 1 || [...name].length > 100) return { status: 400, code: 50035 };
    return { ...it.add(guild.id, type === 0 ? name.toLowerCase().replace(/\s+/g, "-") : name, type, { parent_id, permission_overwrites }), guild_id: guild.id };
  }
  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

  const server = createServer(async (request, response) => {
    const token = (request.headers.authorization ?? "").replace("Bot ", "");
    const answer = (status: number, body: object) => response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
    const path = (request.url ?? "").replace(/^\/api\/v\d+/, "");
    if (path !== "/gateway/bot") {
      let text = "";
      for await (const part of request) text += part;
      const call: Call = { method: request.method ?? "", path, body: text ? JSON.parse(text) : null };
      it.calls.push(call);
      if (!it.bots.has(token)) return answer(401, { message: "401: Unauthorized", code: 0 });
      const refused = it.refuse(call);
      const done = refused && refused !== "cut" ? refused : change(token, call);
      if (it.slowAnswer) await wait(it.slowAnswer);
      if (refused === "cut") return void request.socket.destroy();
      if (done && "status" in done && done.status === 429) {
        const { retryAfter = 0.2, global } = done;
        if (retryAfter !== null) response.setHeader("retry-after", String(retryAfter));
        if (global) response.setHeader("x-ratelimit-global", "true");
      }
      if (done && "status" in done) return answer(done.status, { message: `Not for ${token}`, code: done.code });
      return answer(200, done ?? {});
    }
    it.asked.push(token);
    if (it.slow) await wait(it.slow);
    if (it.broken) return answer(it.broken, { message: `Broken for ${token}`, code: 0 });
    if (!it.late && !it.bots.has(token)) return answer(401, { message: "401: Unauthorized", code: 0 });
    answer(200, { url: `ws://127.0.0.1:${(server.address() as AddressInfo).port}`, shards: 1, session_start_limit: { total: 1000, remaining: 1000, reset_after: 1000, max_concurrency: 1 } });
  });
  server.on("connection", (socket) => sockets.add(socket.on("error", () => {})));
  server.on("upgrade", (request, socket) => {
    it.connections++;
    const key = createHash("sha1").update(`${request.headers["sec-websocket-key"]}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest("base64");
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${key}\r\n\r\n`);
    let sent = 0;
    const write = (message: object) => socket.writable && socket.write(frame(1, Buffer.from(JSON.stringify(message))));
    const mine: Session = {
      token: null,
      send: (t, d) => void write({ op: 0, t, d, s: ++sent }),
      end(code) {
        const body = Buffer.alloc(2);
        body.writeUInt16BE(code);
        if (socket.writable) socket.end(frame(8, body));
        sessions.delete(mine);
      },
    };
    sessions.add(mine);
    socket.on("close", () => sessions.delete(mine));
    const hello = () => write({ op: 10, d: { heartbeat_interval: 41_250 } });
    if (it.slowHello) setTimeout(hello, it.slowHello);
    else hello();

    let rest = Buffer.alloc(0);
    socket.on("data", (bytes) => {
      rest = Buffer.from(readFrames(Buffer.concat([rest, bytes]), (kind, body) => {
        if (kind === 8) {
          it.goodbyes++;
          return void (it.deaf || mine.end(1000));
        }
        if (kind !== 1) return;
        const { op, d } = JSON.parse(body.toString()) as { op: number; d: { token: string; intents: number } };
        if (op === 1) write({ op: 11 });
        if (op !== 2 && op !== 6) return;
        it.logins.push(d.token);
        it.intents.push(d.intents);
        if (it.closesWith) return mine.end(it.closesWith);
        const guilds = it.bots.get(d.token);
        if (!guilds) return mine.end(4004);
        mine.token = d.token;
        if (op === 6) return mine.send("RESUMED", {});
        const user = { id: BOT, username: "Specula", discriminator: "0", avatar: null, bot: true };
        mine.send("READY", { v: 10, user, guilds: guilds.map(({ id }) => ({ id, unavailable: true })), session_id: "a", resume_gateway_url: `ws://127.0.0.1:${(server.address() as AddressInfo).port}`, application: { id: it.applications.get(d.token) ?? testId(8), flags: 0 } });
        for (const guild of guilds) mine.send("GUILD_CREATE", guild);
      }));
    });
  });
  server.listen(port, "127.0.0.1");
  await once(server, "listening");
  it.options.rest.api = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  return it;
}
