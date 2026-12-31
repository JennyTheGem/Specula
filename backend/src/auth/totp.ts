import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

// Codes of an authenticator app: RFC 6238 with SHA-1, which every app knows.
const PERIOD = 30_000;
const DIGITS = 6;
const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

/** As long as the output of SHA-1, as the RFC asks for. */
export const newSecret = () => randomBytes(20);

/** RFC 4648 without the padding, which some apps do not read. */
export function base32(bytes: Buffer) {
  const bits = [...bytes].map((byte) => byte.toString(2).padStart(8, "0")).join("");
  return (bits.match(/.{1,5}/g) ?? []).map((five) => LETTERS[parseInt(five.padEnd(5, "0"), 2)]).join("");
}

/** The time as the codes count it. now in ms. */
export const stepAt = (now: number) => Math.floor(now / PERIOD);

export function codeAt(secret: Buffer, step: number) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const hash = createHmac("sha1", secret).update(counter).digest();
  const number = hash.readUInt32BE(hash[hash.length - 1] & 15) & 0x7fffffff;
  return String(number % 10 ** DIGITS).padStart(DIGITS, "0");
}

/** The step a code belongs to, null when it does not count: a clock may be one step off, and a step counts once. last: the last one that counted. One more than a step ahead comes from a clock that was wrong, and would lock everyone out. */
export function stepOf(secret: Buffer, code: string, now: number, last: number): number | null {
  const step = stepAt(now);
  const after = last > step + 1 ? -Infinity : last;
  const typed = Buffer.from(code);
  const found = [step - 1, step, step + 1].filter((each) => {
    const right = Buffer.from(codeAt(secret, each));
    return typed.length === right.length && timingSafeEqual(typed, right) && each > after;
  });
  return found.at(0) ?? null;
}

/** What the QR code holds. */
export const appAddress = (name: string, secret: Buffer) =>
  `otpauth://totp/Specula:${encodeURIComponent(name)}?secret=${base32(secret)}&issuer=Specula&algorithm=SHA1&digits=${DIGITS}&period=${PERIOD / 1000}`;
