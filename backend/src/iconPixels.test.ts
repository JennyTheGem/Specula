import { deflateSync } from "node:zlib";
import { expect, test } from "vitest";
import { isServerIcon } from "../../shared/serverIcon.ts";
import { address, MAGIC, part, pngParts, testIcon } from "../../shared/testIcon.ts";
import { hasPixels } from "./iconPixels.ts";

const { head, end } = pngParts();
const row = (filter = 0) => [filter, ...Array.from({ length: 64 * 4 }, () => 7)];
const rows = (count: number, filter?: number) => Array.from({ length: count }, () => row(filter)).flat();
const icon = (...data: number[][]) => address([...MAGIC, ...head, ...data.flatMap((one) => part("IDAT", one)), ...end]);
const packed = (pixels: number[]) => [...deflateSync(Uint8Array.from(pixels))];

test("an icon has 64 rows of pixels, in one part or in several, with or without see-through", () => {
  const whole = packed(rows(64, 4));
  for (const good of [testIcon(), testIcon([1, 2, 3]), icon(whole), icon(whole.slice(0, 9), whole.slice(9))]) expect([isServerIcon(good), hasPixels(good)]).toEqual([true, true]);
});

test("right parts with wrong pixels are no icon", () => {
  const broken = packed(rows(64)).with(-1, 0);
  const wrong = { junk: [1, 2, 3], nothing: [], broken, "cut off": packed(rows(64)).slice(0, -6), "a row less": packed(rows(63)), "a byte more": packed([...rows(64), 0]), "ten megabytes": packed(Array<number>(10_000_000).fill(0)), "an unknown filter": packed([...rows(63), ...row(5)]), "words behind the picture": [...packed(rows(64)), ...Buffer.from("GPS 1.5 2.5")] };
  for (const [name, data] of Object.entries(wrong)) expect([name, isServerIcon(icon(data)), hasPixels(icon(data))]).toEqual([name, true, false]);
});
