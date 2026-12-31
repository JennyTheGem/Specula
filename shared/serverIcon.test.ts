import { expect, test } from "vitest";

import { ICON_BYTES, isServerIcon, serverIcon } from "./serverIcon.ts";
import { address, MAGIC, part, pngParts, testIcon } from "./testIcon.ts";

const { head, data, end } = pngParts();
const png = (...parts: number[][]) => address([...MAGIC, ...parts.flat()]);
const text = part("tEXt", [...new TextEncoder().encode("Author\0someone")]);
const exif = part("eXIf", [0x4d, 0x4d, 0, 0x2a]);
/** As long as it needs to be for a file of this size. */
const filled = (bytes: number) => png(head, part("IDAT", Array<number>(bytes - MAGIC.length - head.length - end.length - 12).fill(1)), end);
const changed = (at: number, value: number) => part("IHDR", head.slice(8, -4).map((byte, i) => (i === at ? value : byte)));

test("a plain PNG of 64 by 64 is an icon, with and without see-through, in one part or more, up to 24 KB", () => {
  for (const icon of [testIcon(), testIcon([1, 2, 3]), png(head, part("IDAT", [1]), part("IDAT", [2]), end), filled(ICON_BYTES)]) expect(isServerIcon(icon)).toBe(true);
});

test("anything else is refused and never throws", () => {
  const good = testIcon();
  const wrong: Record<string, unknown> = {
    jpeg: address([0xff, 0xd8, 0xff, 0xe0, 0, 16], "image/jpeg"),
    "jpeg that says png": address([0xff, 0xd8, 0xff, 0xe0, 0, 16]),
    "png that says jpeg": good.replace("png", "jpeg"),
    "65 wide": png(pngParts(65).head, pngParts(65).data, end),
    "65 high": png(pngParts(64, 65).head, pngParts(64, 65).data, end),
    text: png(head, text, data, end),
    exif: png(head, data, exif, end),
    animation: png(head, part("acTL", [0, 0, 0, 1, 0, 0, 0, 0]), data, end),
    "a head of its own colour kind": png(changed(9, 3), data, end),
    "16 bits": png(changed(8, 16), data, end),
    interlaced: png(changed(12, 1), data, end),
    "over 24 KB": filled(ICON_BYTES + 1),
    "bytes after the end": png(head, data, end, [0]),
    "a part after the end": png(head, data, end, data),
    "something in the end": png(head, data, part("IEND", [1])),
    "no pixels": png(head, end),
    "no end": png(head, data),
    "head twice": png(head, head, data, end),
    "a wrong checksum": png(head, data.with(20, 9), end),
    "a length past the end": png(head, [0xff, 0xff, 0xff, 0xff, ...data.slice(4)], end),
    "only the start": address(MAGIC),
    "cut off": good.slice(0, -40),
    "broken base64": `${good.slice(0, -3)}*==`,
    "a space in it": `${good.slice(0, 60)} ${good.slice(60)}`,
    "another way to write it": good.replace(/g==$/, "h=="),
    rubbish: "data:image/png;base64,rubbish",
    empty: "",
    "no picture": "data:image/png;base64,",
    "an address": "https://example.org/icon.png",
    object: { toString: () => good },
    list: [good],
    nothing: undefined,
    number: 5,
  };
  for (const [name, value] of Object.entries(wrong)) expect([name, isServerIcon(value)]).toEqual([name, false]);
  for (let length = 0; length < good.length; length += 97) expect(isServerIcon(good.slice(0, length))).toBe(false);
});

test("what a browser added is taken out, and nothing is made of a wrong picture", () => {
  expect(serverIcon(png(head, part("sRGB", [0]), exif, data, text, end))).toBe(testIcon());
  for (const wrong of [png(pngParts(65).head, pngParts(65).data, end), png(head, data, end, [0]), testIcon().slice(0, -8), "rubbish"]) expect(serverIcon(wrong)).toBeNull();
});
