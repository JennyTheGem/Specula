import type { FileHandle } from "node:fs/promises";
import { createGzip } from "node:zlib";
import { MAX_FILE, type serverFiles, type WalkedFile, type WalkedFolder } from "./serverFiles.ts";
import { padding, TAR_END, tarHeader } from "./tar.ts";

/** In the top folder of a server: its logs, where the image keeps the RCON password, and the pictures of BlueMap with what it notes about them, so that it draws them again. */
const LEFT_OUT = new Set(["logs", "crash-reports", ".rcon-cli.env", ".rcon-cli.yaml", "bluemap/web/maps"]);
const PROPERTIES = "server.properties";
const CHUNK = 256 * 1024;

const pathOf = (names: Buffer[]) => names.map((name) => name.toString("latin1")).join("/");

/** Whether the next line belongs to this one: an odd number of backslashes at its end. */
function goesOn(line: string) {
  let at = line.length;
  while (at && "\r\n".includes(line[at - 1])) at--;
  let slashes = 0;
  while (line[at - 1 - slashes] === "\\") slashes++;
  return slashes % 2 === 1;
}

/** server.properties without each line that has to do with a password or secret, as Java reads it: a line can go on after a backslash, and any letter can be written as its number. */
export function withoutSecrets(text: string): string {
  const lines = text.match(/[^\r\n]*(?:\r\n|\r|\n|$)/g) ?? [];
  const kept: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const first = i;
    while (goesOn(lines[i]) && i + 1 < lines.length) i++;
    const line = lines.slice(first, i + 1).join("");
    const read = line.replace(/\\(?:u([\da-f]{4})|[\r\n]+[ \t\f]*|(.))/gi, (_, code?: string, letter?: string) => (code ? String.fromCharCode(parseInt(code, 16)) : (letter ?? "")));
    if (!/password|secret/i.test(read)) kept.push(line);
  }
  return kept.join("");
}

/**
 * ONLY while Docker says that this server does not run: its whole folder as tar.gz into an open file. Gives how many entries were left out because they are links, pipes or cannot be read.
 * One step after the other, so it holds one chunk in memory and one of Node's four threads. most: throws once the files have more bytes together.
 */
export async function packServer(files: ReturnType<typeof serverFiles>, to: FileHandle, { most = Infinity, signal }: { most?: number; signal?: AbortSignal } = {}): Promise<number> {
  // Most of a world is compressed already, so more would only cost time.
  const gzip = createGzip({ level: 1, chunkSize: 64 * 1024 });
  const ready: Buffer[] = [];
  let failed: unknown;
  gzip.on("data", (part: Buffer) => ready.push(part)).on("error", (error) => (failed = error));
  const store = async () => {
    for (const part of ready.splice(0)) await to.writeFile(part);
  };
  const add = async (bytes: Buffer) => {
    signal?.throwIfAborted();
    await new Promise<void>((done, fail) => void gzip.write(bytes, (error) => (error ? fail(error) : done())));
    await store();
  };

  const chunk = Buffer.allocUnsafe(CHUNK);
  /** Exactly so many bytes: what a file grew by is left out, what is missing at its end is filled with zeros. */
  async function* contentOf({ handle, size }: WalkedFile) {
    for (let at = 0; at < size; ) {
      const wanted = Math.min(CHUNK, size - at);
      const { bytesRead } = await handle.read(chunk, 0, wanted, at);
      yield bytesRead ? chunk.subarray(0, bytesRead) : chunk.subarray(0, wanted).fill(0);
      at += bytesRead || wanted;
    }
  }
  async function head({ names, handle }: WalkedFolder, folder: boolean, size: number) {
    const { mode, uid, gid, mtimeMs } = await handle.stat();
    await add(tarHeader({ names, folder, size, mode: mode & 0o777, uid, gid, mtime: mtimeMs / 1000 }));
  }

  let all = 0;
  let tooLarge = 0;
  async function addFile(file: WalkedFile) {
    const path = pathOf(file.names);
    if (LEFT_OUT.has(path)) return;
    if (path === PROPERTIES) {
      if (file.size > MAX_FILE) return void tooLarge++;
      let text = "";
      for await (const part of contentOf(file)) text += part.toString("latin1");
      const kept = Buffer.from(withoutSecrets(text), "latin1");
      await head(file, false, kept.length);
      return add(Buffer.concat([kept, Buffer.alloc(padding(kept.length))]));
    }
    all += file.size;
    if (all > most) throw new Error("The folder of the server is larger than it was.");
    await head(file, false, file.size);
    for await (const part of contentOf(file)) await add(part);
    await add(Buffer.alloc(padding(file.size)));
  }

  try {
    const walked = await files.walkStopped(addFile, {
      signal,
      async into(folder) {
        if (LEFT_OUT.has(pathOf(folder.names))) return false;
        await head(folder, true, 0);
      },
    });
    const end = new Promise<void>((done) => gzip.once("close", done));
    gzip.end(TAR_END);
    await end;
    if (failed) throw failed;
    await store();
    return walked.leftOut + walked.unreadable + tooLarge;
  } finally {
    gzip.destroy();
  }
}
