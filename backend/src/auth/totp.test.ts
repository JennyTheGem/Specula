import { expect, test } from "vitest";
import { appAddress, base32, codeAt, newSecret, stepAt, stepOf } from "./totp.ts";

const SECRET = Buffer.from("12345678901234567890");
const NOW = 1_234_567_890_000;
const STEP = stepAt(NOW);

test("the codes of RFC 6238, with 6 of its 8 digits", () => {
  const vectors: [seconds: number, code: string][] = [[59, "94287082"], [1111111109, "07081804"], [1111111111, "14050471"], [1234567890, "89005924"], [2000000000, "69279037"], [20000000000, "65353130"]];
  for (const [seconds, code] of vectors) expect(codeAt(SECRET, stepAt(seconds * 1000)), String(seconds)).toBe(code.slice(2));
});

test("base32 as in RFC 4648, without padding", () => {
  const vectors = { "": "", f: "MY", fo: "MZXQ", foo: "MZXW6", foob: "MZXW6YQ", fooba: "MZXW6YTB", foobar: "MZXW6YTBOI" };
  for (const [text, code] of Object.entries(vectors)) expect(base32(Buffer.from(text))).toBe(code);
});

test("a code counts one step to each side and no further", () => {
  const counts = [-2, -1, 0, 1, 2].map((off) => stepOf(SECRET, codeAt(SECRET, STEP + off), NOW, -1));
  expect(counts).toEqual([null, STEP - 1, STEP, STEP + 1, null]);
  for (const wrong of ["", "000000", "12345", "1234567", "abcdef", "\u0661\u0662\u0663\u0664\u0665\u0666"]) expect(stepOf(SECRET, wrong, NOW, -1), wrong).toBeNull();
});

test("only a newer step than the last one counts, unless that comes from a clock that ran ahead", () => {
  const at = (off: number, last: number) => stepOf(SECRET, codeAt(SECRET, STEP + off), NOW, STEP + last);
  expect([at(0, 0), at(-1, 0), at(1, 0), at(1, 1), at(0, 1)]).toEqual([null, null, STEP + 1, null, null]);
  expect([at(-1, 2), at(0, 2), at(0, 5000)]).toEqual([STEP - 1, STEP, STEP]);
});

test("the address names Specula and the account, and each secret is new", () => {
  expect(appAddress("mira.k-1_x", SECRET)).toBe("otpauth://totp/Specula:mira.k-1_x?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&issuer=Specula&algorithm=SHA1&digits=6&period=30");
  const [one, two] = [newSecret(), newSecret()];
  expect([one.length, one.equals(two)]).toEqual([20, false]);
});
