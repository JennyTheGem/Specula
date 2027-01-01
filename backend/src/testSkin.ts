import { deflateSync } from "node:zlib";
import { MAGIC, part } from "../../shared/testIcon.ts";

const ROW = 64 * 4;
export type Colour = [red: number, green: number, blue: number, alpha: number];
/** What stands at a pixel, nothing is see-through black. */
export type Paint = (x: number, y: number) => Colour | undefined;

const inside = (x: number, y: number, left: number) => x >= left && x < left + 8 && y >= 8 && y < 16;
/** Where the face is, and where its hat. */
export const isFace = (x: number, y: number) => inside(x, y, 8);
export const isHat = (x: number, y: number) => inside(x, y, 40);

/** A skin as Mojang has them. Each row takes the next of the five filters. */
export function testSkin(paint: Paint, height = 64) {
  const raw = Buffer.alloc(ROW * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < 64; x++) raw.set(paint(x, y) ?? [0, 0, 0, 0], y * ROW + x * 4);
  const at = (x: number, y: number) => (x < 0 || y < 0 ? 0 : raw[y * ROW + x]);
  const rows = Buffer.alloc((1 + ROW) * height);
  for (let y = 0; y < height; y++) {
    const filter = y % 5;
    rows[y * (1 + ROW)] = filter;
    for (let x = 0; x < ROW; x++) {
      const [left, up, corner] = [at(x - 4, y), at(x, y - 1), at(x - 4, y - 1)];
      const near = left + up - corner;
      const closest = [left, up, corner].reduce((best, value) => (Math.abs(near - value) < Math.abs(near - best) ? value : best));
      rows[y * (1 + ROW) + 1 + x] = at(x, y) - [0, left, up, Math.floor((left + up) / 2), closest][filter];
    }
  }
  return skinFile(64, height, deflateSync(rows));
}

/** A PNG that says this size and format, whatever is packed in it. */
export const skinFile = (width: number, height: number, packed: Buffer, format = [8, 6, 0, 0, 0]) => {
  const size = Buffer.alloc(8);
  size.writeUInt32BE(width, 0);
  size.writeUInt32BE(height, 4);
  return Buffer.from([...MAGIC, ...part("IHDR", [...size, ...format]), ...part("IDAT", [...packed]), ...part("IEND")]);
};
