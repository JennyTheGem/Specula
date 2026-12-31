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

type Session = { token: string | null; send(event: string, data: object): void; end(code: number): void };

/** A made up Discord on this computer, http and gateway: just enough for discord.js to log in, hear of changes and lose its connection. */
export async function testDiscord(port = 0) {
  const sessions = new Set<Session>();
  const it = {
    /** The tokens that work, and the Discord servers of each. */
    bots: new Map<string, RawGuild[]>(),
    /** The token of every try, at the http side and at the gateway. */
    asked: [] as string[],
    askedAt: [] as number[],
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
  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

  const server = createServer(async (request, response) => {
    const token = (request.headers.authorization ?? "").replace("Bot ", "");
    it.asked.push(token);
    it.askedAt.push(performance.now());
    await wait(it.slow);
    const answer = (status: number, body: object) => response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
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
    setTimeout(() => write({ op: 10, d: { heartbeat_interval: 41_250 } }), it.slowHello);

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
        mine.send("READY", { v: 10, user, guilds: guilds.map(({ id }) => ({ id, unavailable: true })), session_id: "a", resume_gateway_url: `ws://127.0.0.1:${(server.address() as AddressInfo).port}`, application: { id: testId(8), flags: 0 } });
        for (const guild of guilds) mine.send("GUILD_CREATE", guild);
      }));
    });
  });
  server.listen(port, "127.0.0.1");
  await once(server, "listening");
  it.options.rest.api = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  return it;
}
