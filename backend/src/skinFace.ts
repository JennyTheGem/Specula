import { deflateSync, inflateSync } from "node:zlib";
import { crc, MAGIC, partsOf } from "../../shared/serverIcon.ts";

/** A skin is 64 wide with 4 bytes a pixel, a face 8 by 8. */
const ROW = 64 * 4;
const SIZE = 8;
/** 8 bit, with see-through, not interlaced. */
const FORMAT = [8, 6, 0, 0, 0];
/** What a skin may unpack to, 64 by 64 takes 16448 bytes. */
const MOST = 20 * 1024;

/** The face of a skin with its hat over it, as a new small PNG. Null for anything that is no skin. Nothing of the file itself goes on. */
export function faceIn(skin: Buffer): Buffer | null {
  const parts = partsOf(skin);
  const head = parts?.[0];
  if (!parts || head?.name !== "IHDR" || head.whole.length !== 25) return null;
  const size = new DataView(head.whole.buffer, head.whole.byteOffset);
  const height = size.getUint32(12);
  if (size.getUint32(8) !== 64 || (height !== 64 && height !== 32) || FORMAT.some((value, at) => head.whole[16 + at] !== value)) return null;
  let rows: Buffer;
  try {
    rows = inflateSync(Buffer.concat(parts.filter(({ name }) => name === "IDAT").map(({ whole }) => whole.subarray(8, -4))), { maxOutputLength: MOST });
  } catch {
    return null;
  }
  const pixels = rows.length === (1 + ROW) * height ? pixelsOf(rows, height) : null;
  return pixels && pngOf(faceOf(pixels, height === 64 || hasHole(pixels)));
}

/** Undoes what each row was changed by before packing. */
function pixelsOf(rows: Buffer, height: number) {
  const pixels = Buffer.alloc(ROW * height);
  for (let y = 0; y < height; y++) {
    const from = y * (1 + ROW);
    const filter = rows[from];
    if (filter > 4) return null;
    for (let x = 0; x < ROW; x++) {
      const at = y * ROW + x;
      const left = x < 4 ? 0 : pixels[at - 4];
      const up = y === 0 ? 0 : pixels[at - ROW];
      const corner = x < 4 || y === 0 ? 0 : pixels[at - ROW - 4];
      pixels[at] = rows[from + 1 + x] + [0, left, up, (left + up) >> 1, filter === 4 ? closest(left, up, corner) : 0][filter];
    }
  }
  return pixels;
}

/** Paeth, as the PNG standard has it. */
function closest(left: number, up: number, corner: number) {
  const [a, b, c] = [left, up, corner].map((value) => Math.abs(left + up - corner - value));
  return a <= b && a <= c ? left : b <= c ? up : corner;
}

/** An old skin without one see-through pixel in its hat part has no hat, Minecraft does the same. */
function hasHole(pixels: Buffer) {
  for (let y = 0; y < 32; y++) for (let x = 32; x < 64; x++) if (pixels[y * ROW + x * 4 + 3] < 128) return true;
  return false;
}

/** Rows with a 0 in front and 3 bytes a pixel. */
function faceOf(pixels: Buffer, withHat: boolean) {
  const face = Buffer.alloc((1 + SIZE * 3) * SIZE);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const [skin, hat] = [8, 40].map((left) => (8 + y) * ROW + (left + x) * 4);
      const cover = withHat ? pixels[hat + 3] / 255 : 0;
      for (let colour = 0; colour < 3; colour++) face[y * (1 + SIZE * 3) + 1 + x * 3 + colour] = Math.round(pixels[hat + colour] * cover + pixels[skin + colour] * (1 - cover));
    }
  }
  return face;
}

function part(name: string, data: Buffer) {
  const whole = Buffer.concat([Buffer.alloc(4), Buffer.from(name), data, Buffer.alloc(4)]);
  whole.writeUInt32BE(data.length, 0);
  whole.writeUInt32BE(crc(whole.subarray(4, -4)), whole.length - 4);
  return whole;
}

const pngOf = (rows: Buffer) => Buffer.concat([Buffer.from(MAGIC), part("IHDR", Buffer.from([0, 0, 0, SIZE, 0, 0, 0, SIZE, 8, 2, 0, 0, 0])), part("IDAT", deflateSync(rows)), part("IEND", Buffer.alloc(0))]);
