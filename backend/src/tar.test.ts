import { expect, test } from "vitest";
import { padding, tarHeader } from "./tar.ts";

const entry = (names: (string | Buffer)[], more: object = {}) => tarHeader({ names: names.map((name) => Buffer.from(name as string)), folder: false, size: 0, mode: 0o644, uid: 10001, gid: 10001, mtime: 1000, ...more });
const text = (header: Buffer, from: number, length: number) => header.subarray(from, from + length).toString("latin1").replace(/\0.*$/s, "");

test("a plain path has one header, with a sum that fits", () => {
  const header = entry(["world", "level.dat"], { size: 700 });
  expect(header).toHaveLength(512);
  expect([text(header, 0, 100), text(header, 100, 8), text(header, 108, 8), text(header, 124, 12), text(header, 136, 12), text(header, 156, 1), text(header, 257, 6)]).toEqual(["world/level.dat", "0000644", "0023421", "00000001274", "00000001750", "0", "ustar"]);
  const sum = parseInt(text(header, 148, 8), 8);
  expect(header.fill(" ", 148, 156).reduce((all, byte) => all + byte, 0)).toBe(sum);
  expect([padding(0), padding(1), padding(512), padding(700)]).toEqual([0, 511, 0, 324]);
});

test("a file over 8 GB has its size in the binary form, and no number is too large or below zero", () => {
  const size = 9 * 2 ** 30;
  const field = entry(["big"], { size }).subarray(124, 136);
  expect(field[0]).toBe(0x80);
  expect(field.readUIntBE(6, 6)).toBe(size);
  expect(text(entry(["big"], { size: 8 * 2 ** 30 - 1 }), 124, 12)).toBe("77777777777");
  expect(text(entry(["old"], { mtime: -5.5 }), 136, 12)).toBe("00000000000");
  expect(() => entry(["odd"], { mtime: 1e300, uid: 2 ** 32 - 2 })).not.toThrow();
});

test("a path that is long or not plain has all of it in an extra header", () => {
  const long = "x".repeat(120);
  for (const names of [["gr\u00fcn"], [long], ["a\nb"]]) {
    const header = entry(names);
    expect([header.length, text(header, 156, 1), text(header, 1024 + 156, 1)]).toEqual([1536, "x", "0"]);
    const line = Buffer.from(` path=${names[0]}\n`);
    const at = header.indexOf(line);
    expect(Number(header.subarray(512, at))).toBe(line.length + (at - 512));
  }
  expect(entry(["a".repeat(100)])).toHaveLength(512);
  expect(entry(["a".repeat(100)], { folder: true })).toHaveLength(1536);
  expect(entry([Buffer.from([0xff])]).includes("21 hdrcharset=BINARY\n")).toBe(true);
});
