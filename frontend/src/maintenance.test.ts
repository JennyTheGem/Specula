import { expect, test } from "vitest";

import { guests, mayJoin, openTo } from "./maintenance";

const rules = { players: ["oxid4te"], operators: ["Mossfox"], admins: ["Kupferkessel"] };
const BOTH = { operators: true, admins: true };
const who = (always: typeof BOTH, banned: string[] = []) => ["oxid4te", "Mossfox", "Kupferkessel", "TinkerTom"].filter((name) => mayJoin({ ...rules, always }, banned.map((player) => ({ player })), name));

test("each setting lets in its own group, picked players always can", () => {
  expect(who(BOTH)).toEqual(["oxid4te", "Mossfox", "Kupferkessel"]);
  expect(who({ operators: true, admins: false })).toEqual(["oxid4te", "Mossfox"]);
  expect(who({ operators: false, admins: true })).toEqual(["oxid4te", "Kupferkessel"]);
  expect(who({ operators: false, admins: false })).toEqual(["oxid4te"]);
});

test("the letter case does not matter, and a ban always wins", () => {
  for (const name of ["MOSSFOX", "kupferkessel", "OXID4TE"]) expect(mayJoin({ ...rules, always: BOTH }, [], name)).toBe(true);
  expect(who(BOTH, ["mossfox", "KUPFERKESSEL", "Oxid4te"])).toEqual([]);
});

test("everyone who can join is there once", () => {
  expect(guests({ ...rules, always: BOTH, players: ["MOSSFOX", "oxid4te"], admins: ["mossfox", "Kupferkessel"] }, [{ player: "kupferkessel" }])).toEqual(["Mossfox", "oxid4te"]);
  // Off as an operator, still in as an admin.
  expect(guests({ ...rules, always: { operators: false, admins: true }, players: [], admins: ["mossfox"] }, [])).toEqual(["Mossfox"]);
});

test("the text names the groups that are on", () => {
  expect([BOTH, { operators: true, admins: false }, { operators: false, admins: true }, { operators: false, admins: false }].map(openTo)).toEqual(["both", "operators", "admins", "picked"]);
});
