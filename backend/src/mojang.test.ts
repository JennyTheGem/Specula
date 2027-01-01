import { expect, test } from "vitest";
import type { Refusal } from "./http/errors.ts";
import { createMojang, LOOKUPS, LOOKUPS_EACH } from "./mojang.ts";
import { OutsideError, type OutsideProblem } from "./outside.ts";

const UUID = "00000000-0000-4000-8000-0000000000af";
const ID = UUID.replaceAll("-", "");

/** Mojang with an answer to pick, a clock to move, and what was called. */
function lookup() {
  const all = { now: 5000, answer: (): unknown => ({ id: ID, name: "Mossfox" }), called: [] as string[], types: new Set<string>() };
  const mojang = createMojang(
    async (address, type) => {
      all.called.push(address);
      all.types.add(type);
      const answer = all.answer();
      return answer === null ? null : Buffer.from(typeof answer === "string" ? answer : JSON.stringify(answer));
    },
    () => all.now,
  );
  return Object.assign(all, { nameOf: (uuid: string) => mojang.nameOf(uuid).catch(({ code }: Refusal) => code), ask: (name = "mossfox", by?: string) => mojang.playerCalled(name, by).catch(({ code, waitFor }: Refusal) => (waitFor === undefined ? code : [code, waitFor])) });
}

test("a name gives Mojang's spelling and the UUID with dashes", async () => {
  const { ask, called, types } = lookup();
  expect(await ask()).toEqual({ name: "Mossfox", uuid: UUID });
  expect([...types]).toEqual(["application/json"]);
  expect(called).toEqual(["https://api.minecraftservices.com/minecraft/profile/lookup/name/mossfox"]);
});

test("only a name goes into the address", async () => {
  const { ask, called } = lookup();
  for (const wrong of ["", "..", "../x", "a/b", "abc?x", "@a", "a b", "Mossfox\n", "a".repeat(17), ["Mossfox"], null]) expect([wrong, await ask(wrong as string)]).toEqual([wrong, "invalid"]);
  expect(called).toEqual([]);
});

test("an id gives the name of today, and only an id goes into the address", async () => {
  const all = lookup();
  expect([await all.nameOf(UUID), all.called]).toEqual(["Mossfox", [`https://api.minecraftservices.com/minecraft/profile/lookup/${ID}`]]);
  for (const wrong of ["", ID, "name/Mossfox", "../x", `${UUID}?x`, UUID.toUpperCase()]) expect([wrong, await all.nameOf(wrong)]).toEqual([wrong, "invalid"]);
  all.answer = () => ({ id: `1${ID.slice(1)}`, name: "Mossfox" });
  expect([await all.nameOf(UUID), all.called.length]).toEqual(["mojangDown", 2]);
  all.answer = () => null;
  expect(await all.nameOf(UUID)).toBe("noSuchPlayer");
  // It counts with the others.
  for (let i = 3; i < LOOKUPS; i++) await all.nameOf(UUID);
  expect([await all.nameOf(UUID), await all.ask()]).toEqual(["wait", ["wait", expect.any(Number)]]);
});

test("nobody has the name, or Mojang gives no usable answer: two things", async () => {
  const all = lookup();
  all.answer = () => null;
  expect(await all.ask()).toBe("noSuchPlayer");
  const wrong = ["", "<html>", "null", "[]", "5", {}, { id: ID }, { name: "Mossfox" }, { id: ID.slice(1), name: "Mossfox" }, { id: `${ID}0`, name: "Mossfox" }, { id: [ID], name: "Mossfox" }, { id: ID, name: "Mossfox\n" }, { id: ID, name: 5 }, { id: ID, name: "Birkenrinde" }];
  for (const answer of wrong) {
    all.answer = () => answer;
    expect([answer, await all.ask()]).toEqual([answer, "mojangDown"]);
  }
  for (const problem of ["unreachable", "tooLate", "tooBig", "refused"] satisfies OutsideProblem[]) {
    all.answer = () => {
      throw new OutsideError(problem);
    };
    expect([problem, await all.ask()]).toEqual([problem, "mojangDown"]);
  }
  // One of our own is no fault of Mojang.
  await expect(createMojang(() => Promise.reject(new Error("a bug")), () => 0).playerCalled("Mossfox")).rejects.toThrow("a bug");
});

test("at most 30 lookups in any minute, whatever comes back, and the answer says how long to wait", async () => {
  const all = lookup();
  const start = all.now;
  all.answer = () => null;
  // At once too: each counts before its answer.
  expect(await Promise.all(Array.from({ length: LOOKUPS / 2 }, () => all.ask()))).toEqual(Array(LOOKUPS / 2).fill("noSuchPlayer"));
  all.now = start + 40_000;
  for (let i = 0; i < LOOKUPS / 2; i++) await all.ask();
  expect([all.called.length, LOOKUPS]).toEqual([30, 30]);
  all.now = start + 40_500.5;
  expect(await all.ask()).toEqual(["wait", 19_500]);
  // A wrong name costs nothing, and a refused one does not make the wait longer.
  expect(await all.ask("@a")).toBe("invalid");
  all.now = start + 59_999;
  expect([await all.ask(), all.called.length]).toEqual([["wait", 1], 30]);
  all.now = start + 60_000;
  for (let i = 0; i < LOOKUPS / 2; i++) expect(await all.ask()).toBe("noSuchPlayer");
  expect([await all.ask(), all.called.length]).toEqual([["wait", 40_000], 45]);
});

test("one account has at most 10 of them, the others go on", async () => {
  const all = lookup();
  all.answer = () => null;
  expect(await Promise.all(Array.from({ length: LOOKUPS_EACH + 1 }, () => all.ask("nobody", "mira")))).toEqual([...Array(10).fill("noSuchPlayer"), ["wait", 60_000]]);
  expect([await all.ask("nobody", "adam"), await all.ask("nobody"), all.called.length]).toEqual(["noSuchPlayer", "noSuchPlayer", 12]);
  all.now += 60_000;
  expect(await all.ask("nobody", "mira")).toBe("noSuchPlayer");
});
