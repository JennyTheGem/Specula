import { inflateSync } from "node:zlib";
import { ICON_SIZE, partsOf } from "../../shared/serverIcon.ts";

/** Whether an icon that isServerIcon took has real pixels: 64 rows, each with a known filter in front. A browser shows wrong ones as an empty picture, without an error. */
export function hasPixels(icon: string): boolean {
  const parts = partsOf(Buffer.from(icon.slice(icon.indexOf(",") + 1), "base64")) ?? [];
  const packed = Buffer.concat(parts.filter(({ name }) => name === "IDAT").map(({ whole }) => whole.subarray(8, -4)));
  const row = 1 + ICON_SIZE * (parts[0]?.whole[17] === 6 ? 4 : 3);
  try {
    // Node's types leave out what info gives.
    const { buffer: pixels, engine } = inflateSync(packed, { maxOutputLength: row * ICON_SIZE, info: true }) as unknown as { buffer: Buffer; engine: { bytesWritten: number } };
    // It stops at the end of the picture, whatever comes behind it.
    return engine.bytesWritten === packed.length && pixels.length === row * ICON_SIZE && pixels.every((byte, at) => at % row !== 0 || byte <= 4);
  } catch {
    return false;
  }
}
