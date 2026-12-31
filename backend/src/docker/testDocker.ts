import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** A socket nobody else has: a pipe on Windows. */
export function testSocket() {
  if (process.platform === "win32") return { path: `\\\\.\\pipe\\specula-test-${randomUUID()}`, remove: () => {} };
  const folder = mkdtempSync(join(tmpdir(), "specula-"));
  return { path: join(folder, "s"), remove: () => rmSync(folder, { recursive: true, force: true }) };
}

export type Asked = { method: string; path: string; query: URLSearchParams; body: unknown };
/** What it answers: [status, body], or it writes the answer itself and returns nothing. */
export type Answer = (asked: Asked, res: ServerResponse) => [number, unknown?] | undefined | Promise<[number, unknown?] | undefined>;

/** Pretends to be Docker and writes down everything it gets. The version is cut off the address. */
export async function fakeDocker(answer: Answer) {
  const asked: Asked[] = [];
  const socket = testSocket();
  const server = createServer(async (req: IncomingMessage, res) => {
    let text = "";
    for await (const part of req) text += part;
    const url = new URL(req.url!, "http://docker");
    const one = { method: req.method!, path: url.pathname.replace(/^\/v1\.45/, ""), query: url.searchParams, body: text ? JSON.parse(text) : undefined };
    asked.push(one);
    const given = await answer(one, res);
    if (!given) return;
    res.writeHead(given[0], { "content-type": "application/json" });
    res.end(given[1] === undefined ? undefined : typeof given[1] === "string" ? given[1] : JSON.stringify(given[1]));
  });
  server.listen(socket.path);
  await once(server, "listening");
  return {
    path: socket.path,
    asked,
    /** Method and address of each call so far. */
    calls: () => asked.map(({ method, path }) => `${method} ${path}`),
    /** What changes something. */
    changes: () => asked.filter(({ method }) => method !== "GET"),
    async close() {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
      socket.remove();
    },
  };
}

/** One frame of Docker's log. */
export function frame(text: string | Buffer, { stream = 1, length = Buffer.byteLength(text) } = {}) {
  const head = Buffer.alloc(8);
  head[0] = stream;
  head.writeUInt32BE(length, 4);
  return Buffer.concat([head, Buffer.from(text)]);
}
