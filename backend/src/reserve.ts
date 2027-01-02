import { randomFill } from "node:crypto";
import { lstatSync, unlinkSync } from "node:fs";
import { appendFile, lstat, open, unlink } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";

/** A file that only takes room in the data folder, until the disk is full. */
export const RESERVE = "full-disk-reserve";
/** Empty. With no free file left SQLite needs two to open a database that was closed clean. */
export const RESERVE_FILE = `${RESERVE}-2`;
export const RESERVE_SIZE = 50 * 1024 ** 2;
const PIECE = 1024 ** 2;
/** One that is too small and was not written to for so long is half made. A younger one can be on its way in another Specula on the same folder. */
const LEFT = 60_000;

const fill = promisify(randomFill<Buffer>);

const partsOf = (dataDir: string) => [RESERVE, RESERVE_FILE].flatMap((name) => {
  const file = join(dataDir, name);
  const found = lstatSync(file, { throwIfNoEntry: false });
  return found?.isFile() ? [{ file, size: found.size }] : [];
});
/** In bytes, what giving it back would free. */
export const reserveSize = (dataDir: string) => partsOf(dataDir).reduce((sum, { size }) => sum + size, 0);

/** Gives the room back. False when there was none to give. A link or a folder in its place stays. */
export function dropReserve(dataDir: string) {
  const parts = partsOf(dataDir);
  for (const { file } of parts) unlinkSync(file);
  return parts.length > 0;
}

/** Makes it, when it is not there whole. Random bytes: a file of zeros takes no room on some disks. */
export async function makeReserve(dataDir: string, signal: AbortSignal, size = RESERVE_SIZE) {
  const file = join(dataDir, RESERVE);
  const found = await lstat(file).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (found && !found.isFile()) throw new Error(`${file} is not a file of Specula. Without it there is no reserve for a full disk.`);
  const makeSecond = () => appendFile(join(dataDir, RESERVE_FILE), "", { mode: 0o600 });
  if (found?.size === size) return makeSecond();
  if (found) {
    if (Math.abs(Date.now() - found.mtimeMs) < LEFT) return;
    await unlink(file);
  }
  signal.throwIfAborted();
  const handle = await open(file, "wx", 0o600);
  try {
    try {
      const piece = Buffer.alloc(PIECE);
      for (let left = size; left > 0; left -= PIECE) {
        await fill(piece);
        await handle.appendFile(piece.subarray(0, Math.min(left, PIECE)));
        signal.throwIfAborted();
      }
      await handle.datasync();
      signal.throwIfAborted();
    } finally {
      await handle.close();
    }
  } catch (error) {
    await unlink(file).catch(() => {});
    throw error;
  }
  signal.throwIfAborted();
  await makeSecond();
}
