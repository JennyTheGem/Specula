import { crc } from "./serverIcon.ts";

const uint32 = (value: number) => [24, 16, 8, 0].map((by) => (value >>> by) & 255);
const letters = (text: string) => [...text].map((letter) => letter.charCodeAt(0));
export const part = (name: string, data: number[] = []) => {
  const named = [...letters(name), ...data];
  return [...uint32(data.length), ...named, ...uint32(crc(Uint8Array.from(named)))];
};
export const MAGIC = [0x89, ...letters("PNG\r\n\x1a\n")];
export const address = (bytes: number[], type = "image/png") => `data:${type};base64,${btoa(bytes.map((byte) => String.fromCharCode(byte)).join(""))}`;

/** The three parts of a one coloured PNG, packed without compression. */
export function pngParts(width = 64, height = 64, colour = [46, 125, 80, 255]) {
  const pixels = Array.from({ length: height }, () => [0, ...Array.from({ length: width }, () => colour).flat()]).flat();
  let [a, b] = [1, 0];
  for (const byte of pixels) b = (b + (a = (a + byte) % 65521)) % 65521;
  const size = [pixels.length & 255, pixels.length >> 8];
  return {
    head: part("IHDR", [...uint32(width), ...uint32(height), 8, colour.length === 4 ? 6 : 2, 0, 0, 0]),
    data: part("IDAT", [0x78, 0x01, 1, ...size, ...size.map((byte) => byte ^ 255), ...pixels, ...uint32(((b << 16) | a) >>> 0)]),
    end: part("IEND"),
  };
}

export function testIcon(colour?: number[]) {
  const { head, data, end } = pngParts(64, 64, colour);
  return address([...MAGIC, ...head, ...data, ...end]);
}
