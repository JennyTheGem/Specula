import { createServer, type AddressInfo, type Socket } from "node:net";

/** One packet as the server sends it. length can be a lie. */
export function rconPacket(id: number, type: number, text: string | Buffer, length?: number) {
  const body = Buffer.from(text as string);
  const bytes = Buffer.alloc(14 + body.length);
  bytes.writeInt32LE(length ?? 10 + body.length, 0);
  bytes.writeInt32LE(id, 4);
  bytes.writeInt32LE(type, 8);
  body.copy(bytes, 12);
  return bytes;
}

export type RconAsked = { id: number; type: number; text: string };
type Given = {
  password?: string;
  /** What a command says. It reads nothing until that is there, as the real one. */
  answer?: (command: string) => string | Promise<string>;
  /** Comes first. True: it has dealt with this packet itself, such as with a lie. */
  instead?: (socket: Socket, asked: RconAsked) => boolean | void | Promise<boolean | void>;
};

/**
 * A Minecraft server that is only its RCON line, for tests. As strict as the real one: it takes what one read gives it for one packet,
 * and closes the line when that is two, or more than 1460 bytes.
 */
export async function fakeRcon({ password = "right", answer = (command) => `did ${command}`, instead }: Given = {}) {
  const ran: string[] = [];
  const lines = new Set<Socket>();
  let opened = 0;

  async function serve(socket: Socket) {
    let signedIn = false;
    // Everything that came while it was busy is one read.
    for await (const read of socket as AsyncIterable<Buffer>) {
      if (read.length < 14 || read.length > 1460 || read.readInt32LE(0) !== read.length - 4) return;
      const [id, type] = [read.readInt32LE(4), read.readInt32LE(8)];
      const text = read.toString("utf8", 12, read.indexOf(0, 12));
      if (await instead?.(socket, { id, type, text })) continue;
      if (type === 3) {
        signedIn = text === password;
        socket.write(rconPacket(signedIn ? id : -1, 2, ""));
      } else if (type !== 2) sendParts(socket, id, `Unknown request ${type.toString(16)}`);
      else if (!signedIn) socket.write(rconPacket(-1, 2, ""));
      else {
        ran.push(text);
        sendParts(socket, id, await answer(text));
      }
    }
  }

  const server = createServer({ noDelay: true }, (socket) => {
    opened++;
    lines.add(socket);
    socket.on("error", () => {}).on("close", () => lines.delete(socket));
    void serve(socket).catch(() => {}).finally(() => socket.destroy());
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    host: "127.0.0.1",
    port: (server.address() as AddressInfo).port,
    password,
    /** Every command that ran, in its order. */
    ran,
    lines,
    /** How often someone connected. */
    get opened() {
      return opened;
    },
    /** As when the server crashes. */
    cut: () => lines.forEach((socket) => socket.destroy()),
    close: () => {
      lines.forEach((socket) => socket.destroy());
      return new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
export type FakeRcon = Awaited<ReturnType<typeof fakeRcon>>;

/** In parts of 4096 letters. Half an emoji at the end of one becomes "?", as in Java. */
function sendParts(socket: Socket, id: number, text: string) {
  do {
    socket.write(rconPacket(id, 0, text.slice(0, 4096).replace(/[\ud800-\udfff]/gu, "?")));
    text = text.slice(4096);
  } while (text);
}
