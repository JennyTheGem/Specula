import { readFileSync } from "node:fs";
import { expect, onTestFinished, test, vi } from "vitest";
import { createPasswords, QUEUE, samePassword, SCRYPT } from "./passwords.ts";

const CHEAP = { N: 16, r: 1, p: 1 };
const { problem, hash, check, checkNothing, needsRehash } = createPasswords(CHEAP);

test.each([
  ["minecraft123", "tooCommon"],
  ["MineCraft123", "tooCommon"],
  ["Password123!", "tooCommon"],
  ["1234567890", "tooCommon"],
  ["MEINPASSWORT", "tooCommon"],
  ["mira1234567", "invalid"],
  ["Mira20261227", "tooCommon"],
  ["123456789", "invalid"],
  ["x".repeat(201), "invalid"],
  [1234567890, "invalid"],
  [["correct-horse"], "invalid"],
  ["correct-horse", null],
])("the new password %j of mira: %s", (password, code) => expect(problem(password, "mira")).toBe(code));

test("the common list has only what can be typed as a password", () => {
  const list = readFileSync(new URL("common.txt", import.meta.url), "utf8").split(/\r?\n/).filter((line) => line && !line.startsWith("#"));
  expect(list.length).toBeGreaterThan(1000);
  expect(list.filter((word) => word !== word.normalize("NFC").toLowerCase() || Array.from(word).length < 10)).toEqual([]);
});

test("only the same password opens a hash, whichever way its ä was typed", async () => {
  const one = "K\u00e4sekuchen-Rezept";
  const two = "Ka\u0308sekuchen-Rezept";
  const stored = await hash(one, "known");
  expect(stored).not.toContain("sekuchen");
  expect(await Promise.all([one, two, one.toLowerCase(), `${one} `, ""].map((password) => check(password, stored, "known")))).toEqual([true, true, false, false, false]);
  expect(await check(one, await hash(two, "known"), "known")).toBe(true);
  expect(await hash(one, "known")).not.toBe(stored);
});

test("two passwords that open the same hash are the same", async () => {
  // Half a character: every one of them becomes the same bytes.
  for (const [one, two] of [["K\u00e4sekuchen", "Ka\u0308sekuchen"], ["correct-horse\ud800", "correct-horse\ud801"]]) {
    expect([await check(one, await hash(two, "known"), "known"), samePassword(one, two)]).toEqual([true, true]);
  }
  expect(samePassword("correct-horse", "Correct-horse")).toBe(false);
});

test("a stored text that is no hash, or one that would cost far too much, opens for nobody", async () => {
  const good = await hash("correct-horse", "known");
  const [, , , , salt, key] = good.split("$");
  for (const bad of ["", "x", good.slice(1), `${good}a`, `scrypt$1048576$8$1$${salt}$${key}`, `scrypt$16$1$1$${salt}$`]) {
    expect(await check("correct-horse", bad, "known"), bad).toBe(false);
    expect(needsRehash(bad), bad).toBe(true);
  }
});

test("a real hash that costs more than any of ours is not even tried", async () => {
  const dear = await createPasswords({ N: 2 ** 15, r: 1, p: 33 }).hash("correct-horse", "known");
  expect(await check("correct-horse", dear, "known")).toBe(false);
});

test("a hash with other settings still opens and asks for a new one", async () => {
  const old = await createPasswords({ N: 8, r: 1, p: 1 }).hash("correct-horse", "known");
  expect([await check("correct-horse", old, "known"), needsRehash(old), needsRehash(await hash("correct-horse", "known"))]).toEqual([true, true, false]);
});

test("the real settings run in Node", async () => {
  const real = createPasswords();
  const stored = await real.hash("correct-horse", "known");
  expect(stored).toMatch(`scrypt$${SCRYPT.N}$8$3$`);
  expect([await real.check("correct-horse", stored, "stranger"), await real.check("wrong-horse", stored, "stranger")]).toEqual([true, false]);
});

const outcomes = async (work: Promise<unknown>[]) => (await Promise.allSettled(work)).map((each) => (each.status === "fulfilled" ? "ran" : each.reason.code));

test("too many strangers at once are refused, and they never take the place of the others", async () => {
  const strangers = outcomes(Array.from({ length: 50 }, () => checkNothing("x", "stranger")));
  const known = outcomes([checkNothing("x", "known")]);
  expect(await known).toEqual(["ran"]);
  const all = await strangers;
  expect(all).toEqual([...Array(1 + QUEUE).fill("ran"), ...Array(49 - QUEUE).fill("busy")]);
  // The places are free again.
  expect(await outcomes([checkNothing("x", "stranger")])).toEqual(["ran"]);
});

test("an error of scrypt is busy and told to whoever runs it, and the next one gets its turn", async () => {
  const warned = vi.spyOn(process, "emitWarning").mockReturnValue();
  onTestFinished(() => warned.mockRestore());
  const broken = createPasswords({ N: 3, r: 1, p: 1 });
  const stored = await hash("correct-horse", "known");
  expect(await outcomes([broken.hash("x", "known"), broken.checkNothing("x", "known"), broken.check("correct-horse", stored, "known")])).toEqual(["busy", "busy", "ran"]);
  expect(warned.mock.calls.map(([error]) => (error as NodeJS.ErrnoException).code)).toEqual(Array(2).fill("ERR_CRYPTO_INVALID_SCRYPT_PARAMS"));
});
