import { isUtf8 } from "node:buffer";

export const BLOCK = 512;
/** Two empty blocks end an archive. */
export const TAR_END = Buffer.alloc(2 * BLOCK);

/** names from the top folder down, as bytes: on Linux a name can be anything. mtime in seconds. */
export type TarEntry = { names: Buffer[]; folder: boolean; size: number; mode: number; uid: number; gid: number; mtime: number };

/** How many empty bytes fill the last block. */
export const padding = (size: number) => (BLOCK - (size % BLOCK)) % BLOCK;

/** As text in octal, or in the binary form of GNU once that has too few digits, such as for a file over 8 GB. */
function numberField(value: number, length: number) {
  const whole = Math.min(Math.max(0, Math.trunc(value)), 2 ** 48 - 1);
  const octal = whole.toString(8);
  if (octal.length < length) return Buffer.from(`${octal.padStart(length - 1, "0")}\0`);
  const field = Buffer.alloc(length);
  field[0] = 0x80;
  field.writeUIntBE(whole, length - 6, 6);
  return field;
}

function block(path: Buffer, type: string, { size, mode, uid, gid, mtime }: Omit<TarEntry, "names" | "folder">) {
  const header = Buffer.alloc(BLOCK);
  path.copy(header, 0, 0, 100);
  numberField(mode, 8).copy(header, 100);
  numberField(uid, 8).copy(header, 108);
  numberField(gid, 8).copy(header, 116);
  numberField(size, 12).copy(header, 124);
  numberField(mtime, 12).copy(header, 136);
  // The sum counts its own field as spaces.
  header.write("        ", 148);
  header.write(type, 156);
  header.write("ustar\x0000", 257);
  const sum = header.reduce((all, byte) => all + byte, 0);
  header.write(`${sum.toString(8).padStart(6, "0")}\0 `, 148);
  return header;
}

/** One line of the extra header. Its length counts itself. */
function record(key: string, value: Buffer) {
  const rest = Buffer.concat([Buffer.from(` ${key}=`), value, Buffer.from("\n")]);
  let length = rest.length;
  while (length !== rest.length + String(length).length) length = rest.length + String(length).length;
  return Buffer.concat([Buffer.from(String(length)), rest]);
}

/** What stands before the content of an entry. A path that is long or not plain ASCII gets an extra header (pax) with all of it. */
export function tarHeader({ names, folder, ...rest }: TarEntry): Buffer {
  const path = Buffer.from(names.map((name) => name.toString("latin1")).join("/") + (folder ? "/" : ""), "latin1");
  const main = (shown: Buffer) => block(shown, folder ? "5" : "0", rest);
  if (path.length <= 100 && path.every((byte) => byte >= 0x20 && byte < 0x7f)) return main(path);
  const extra = Buffer.concat([...(isUtf8(path) ? [] : [record("hdrcharset", Buffer.from("BINARY"))]), record("path", path)]);
  const before = block(Buffer.from("PaxHeader"), "x", { ...rest, size: extra.length, mode: 0o600 });
  return Buffer.concat([before, extra, Buffer.alloc(padding(extra.length)), main(Buffer.from(path.map((byte) => (byte >= 0x20 && byte < 0x7f ? byte : 0x5f))))]);
}
