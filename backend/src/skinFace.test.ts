import { deflateSync, inflateSync } from "node:zlib";
import { expect, test, vi } from "vitest";
import { partsOf } from "../../shared/serverIcon.ts";
import { MAGIC, part } from "../../shared/testIcon.ts";
import { faceIn } from "./skinFace.ts";
import { isFace, isHat, skinFile, testSkin, type Colour, type Paint } from "./testSkin.ts";

vi.mock("node:zlib", async (original) => {
  const zlib = await original<typeof import("node:zlib")>();
  return { ...zlib, inflateSync: vi.fn(zlib.inflateSync) };
});

/** Every pixel another colour, so a wrong place or filter shows. The green steps of 50 bring the ties of the last filter. */
const skin = (x: number, y: number): Colour => [x * 4, ((Math.imul(x * 64 + y, 2_654_435_761) >>> 16) % 6) * 50, (x * 7 + y * 13) % 256, 255];
const RED: Colour = [200, 10, 10, 255];

/** The colours of a face, and what its file holds. */
function read(face: Buffer) {
  const parts = partsOf(face)!;
  const rows = inflateSync(Buffer.from(parts[1].whole.subarray(8, -4)));
  return { names: parts.map(({ name }) => name).join(), head: [...parts[0].whole.subarray(8, -4)], at: (x: number, y: number) => [...rows.subarray(y * 25 + 1 + x * 3, y * 25 + 4 + x * 3)] };
}
const colours = (paint: Paint, height?: number) => {
  const { at } = read(faceIn(testSkin(paint, height))!);
  return Array.from({ length: 64 }, (_, i) => at(i % 8, i >> 3));
};
const expected = (paint: (x: number, y: number) => Colour) => Array.from({ length: 64 }, (_, i) => paint(i % 8, i >> 3).slice(0, 3));

test("the face comes out of the right place, whatever filter its rows have, as a small PNG of our own", () => {
  const paint: Paint = (x, y) => (isHat(x, y) ? undefined : skin(x, y));
  expect(colours(paint)).toEqual(expected((x, y) => skin(8 + x, 8 + y)));
  const face = faceIn(testSkin(paint))!;
  const { names, head } = read(face);
  expect([names, head]).toEqual(["IHDR,IDAT,IEND", [0, 0, 0, 8, 0, 0, 0, 8, 8, 2, 0, 0, 0]]);
  expect(face.length).toBeLessThan(400);
});

test("the hat lies over the face, and half see-through it mixes", () => {
  const paint: Paint = (x, y) => (isHat(x, y) ? (x < 42 ? RED : x < 44 ? [200, 10, 10, 51] : undefined) : isFace(x, y) ? [100, 110, 210, 255] : undefined);
  expect(colours(paint)).toEqual(expected((x) => (x < 2 ? RED : x < 4 ? [120, 90, 170, 255] : [100, 110, 210, 255])));
});

test("an old skin of 64 by 32 gives its face with the hat, and without one when that part has no hole", () => {
  const paint: Paint = (x, y) => (isHat(x, y) ? (x < 44 ? RED : undefined) : x < 32 ? skin(x, y) : undefined);
  expect(colours(paint, 32)).toEqual(expected((x, y) => (x < 4 ? RED : skin(8 + x, 8 + y))));
  // Everything beside the body was black in many of them.
  expect(colours((x, y) => (x < 32 ? skin(x, y) : [0, 0, 0, 255]), 32)).toEqual(expected((x, y) => skin(8 + x, 8 + y)));
});

test("what is no skin gives no face, and a big one is never unpacked", () => {
  const good = testSkin(skin);
  const rows = (height: number, filter = 0) => deflateSync(Buffer.alloc(257 * height, filter));
  const wrong: Record<string, Buffer> = {
    empty: Buffer.alloc(0),
    "no PNG": Buffer.from("<html>"),
    "cut off": good.subarray(0, -20),
    "one wrong byte": Buffer.from(good.map((byte, at) => (at === 60 ? byte ^ 1 : byte))),
    "only a start": Buffer.from(MAGIC),
    "no head": Buffer.from([...MAGIC, ...part("IDAT", [...rows(64)]), ...part("IEND")]),
    "a short head": Buffer.from([...MAGIC, ...part("IHDR", [0, 0, 0, 64]), ...part("IDAT", [...rows(64)]), ...part("IEND")]),
    "30000 by 30000": skinFile(30_000, 30_000, rows(64)),
    "128 by 128": skinFile(128, 128, rows(64)),
    "128 by 64": skinFile(128, 64, rows(64)),
    "64 by 48": skinFile(64, 48, rows(48)),
    "16 bit": skinFile(64, 64, rows(64), [16, 6, 0, 0, 0]),
    "without see-through": skinFile(64, 64, rows(64), [8, 2, 0, 0, 0]),
    "a palette": skinFile(64, 64, rows(64), [8, 3, 0, 0, 0]),
    interlaced: skinFile(64, 64, rows(64), [8, 6, 0, 0, 1]),
    "unpacks to 30 MB": skinFile(64, 64, deflateSync(Buffer.alloc(30 * 1024 * 1024))),
    "too short": skinFile(64, 64, rows(63)),
    "too long": skinFile(64, 64, rows(65)),
    "not packed": skinFile(64, 64, Buffer.alloc(100, 7)),
    "an unknown filter": skinFile(64, 64, rows(64, 5)),
  };
  expect(wrong["unpacks to 30 MB"].length).toBeLessThan(64 * 1024);
  for (const [name, file] of Object.entries(wrong)) expect([name, faceIn(file)]).toEqual([name, null]);
  const { results } = vi.mocked(inflateSync).mock;
  results.length = 0;
  faceIn(wrong["unpacks to 30 MB"]);
  // It stopped on the way.
  expect(results.map(({ type }) => type)).toEqual(["throw"]);
  expect(faceIn(good)).not.toBeNull();
});
