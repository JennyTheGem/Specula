/** Minecraft takes a server's icon in this size only. */
export const ICON_SIZE = 64;
/** A multiple of 3, so the length of the base64 says the same. */
export const ICON_BYTES = 24 * 1024;

const START = "data:image/png;base64,";
/** What every PNG starts with. */
export const MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
/** What a picture without a palette needs. Everything else can say something about where it is from. */
const NEEDED = ["IHDR", "IDAT", "IEND"];

/** The checksum a PNG keeps behind each part. */
export function crc(bytes: Uint8Array) {
  let sum = ~0;
  for (const byte of bytes) {
    sum ^= byte;
    for (let bit = 0; bit < 8; bit++) sum = (sum >>> 1) ^ (sum & 1 && 0xedb88320);
  }
  return ~sum >>> 0;
}

/** The parts of a PNG that is whole and ends with its last one, or null. */
export function partsOf(bytes: Uint8Array) {
  if (!MAGIC.every((byte, at) => bytes[at] === byte)) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const parts: { name: string; whole: Uint8Array }[] = [];
  for (let at = MAGIC.length; at < bytes.length; ) {
    // Length, name and checksum are 4 bytes each.
    if (bytes.length - at < 12) return null;
    const end = at + 12 + view.getUint32(at);
    if (end > bytes.length || crc(bytes.subarray(at + 4, end - 4)) !== view.getUint32(end - 4)) return null;
    parts.push({ name: String.fromCharCode(...bytes.subarray(at + 4, at + 8)), whole: bytes.subarray(at, end) });
    at = end;
  }
  return parts;
}

/** 64 by 64 with 8 bits a colour, with or without see-through, not interlaced. */
function isHead(head: Uint8Array) {
  const view = new DataView(head.buffer, head.byteOffset, head.byteLength);
  const [bits, colours, ...rest] = head.subarray(16, -4);
  return head.length === 25 && view.getUint32(8) === ICON_SIZE && view.getUint32(12) === ICON_SIZE && bits === 8 && (colours === 2 || colours === 6) && rest.every((value) => value === 0);
}

function bytesOf(value: string) {
  try {
    const text = atob(value.slice(START.length));
    // Only the one way to write it, or two values could be the same picture.
    return START + btoa(text) === value ? Uint8Array.from(text, (letter) => letter.charCodeAt(0)) : null;
  } catch {
    return null;
  }
}

/** The one check for the page and the backend: a data address of a plain PNG, nothing beside the picture in it. It does not unpack the pixels. */
export function isServerIcon(value: unknown): value is string {
  if (typeof value !== "string" || !value.startsWith(START) || value.length > START.length + (ICON_BYTES / 3) * 4) return false;
  const bytes = bytesOf(value);
  const parts = bytes && partsOf(bytes);
  return parts !== null && /^IHDR(?:,IDAT)+,IEND$/.test(parts.map(({ name }) => name).join()) && isHead(parts[0].whole) && parts.at(-1)!.whole.length === 12;
}

/** A PNG as an icon, without what a browser added to it, or null. Both are data addresses. */
export function serverIcon(png: string): string | null {
  const bytes = bytesOf(png);
  const parts = (bytes && partsOf(bytes))?.filter(({ name }) => NEEDED.includes(name)) ?? [];
  const text = [MAGIC, ...parts.map(({ whole }) => whole)].map((part) => String.fromCharCode(...part)).join("");
  const icon = START + btoa(text);
  return isServerIcon(icon) ? icon : null;
}
