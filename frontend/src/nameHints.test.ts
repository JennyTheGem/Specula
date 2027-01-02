import { expect, test } from "vitest";

import { nameHints } from "./nameHints";

const people = (online: string[], whitelist: string[] = [], banned: string[] = []) => ({
  online: online.map((name) => ({ name, joinedAt: 0 })),
  whitelist,
  banned: banned.map((player) => ({ player, until: null, reason: "" })),
});
const some = people(["Mossfox", "alina"], ["ALINA", "Alex", "Mossfox"], ["Algernon", "Zed"]);
/** | is the cursor. */
const names = (line: string, who = some, keep?: string) => nameHints(line.replace("|", ""), line.indexOf("|"), who, keep)?.names ?? null;

test("online comes before the whitelist, nobody twice, and banned ones only after pardon", () => {
  expect(names("kick al|")).toEqual(["alina", "Alex"]);
  expect(names("kick z|")).toBeNull();
  for (const line of ["pardon a|", "/pardon a|", "minecraft:pardon Zed a|", "PARDON a|"]) expect(names(line), line).toEqual(["Algernon"]);
  expect(names("pardon m|")).toBeNull();
  expect(names("say pardon m|")).toEqual(["Mossfox"]);
});

test("it starts in the second word, with a letter, and a slash changes nothing", () => {
  for (const line of ["al|", "/al|", "  al|", "/ al|", "kick |", "kick |al", "kick al |", "|"]) expect(names(line), line).toBeNull();
  for (const line of ["/kick al|", "  kick   al|", "gamemode creative al|"]) expect(names(line), line).toEqual(["alina", "Alex"]);
});

test("the word at the cursor counts, all of it", () => {
  expect(nameHints("tp al Mossfox", 5, some)).toEqual({ from: 3, to: 5, names: ["alina", "Alex"] });
  expect(nameHints("tp alex Mossfox", 4, some)).toEqual({ from: 3, to: 7, names: ["Alex"] });
  expect(names("tp a|lx Mossfox")).toBeNull();
});

test("a whole name that nothing else fits has no list", () => {
  expect(names("kick Alex|")).toBeNull();
  expect(names("kick alex|")).toEqual(["Alex"]);
  expect(names("kick Al|", people(["Al", "Alex"]))).toEqual(["Al", "Alex"]);
});

test("only names that may go into a command, at most 6, and the highlighted one stays", () => {
  expect(names("kick @|", people(["@a"]))).toBeNull();
  expect(names("kick a|", people(["a b", "a;stop", "a".repeat(17), "ab"]))).toEqual(["ab"]);
  expect(names("kick .s|", people([".Steve"]))).toEqual([".Steve"]);
  const many = people(["a1", "a2", "a3", "a4", "a5", "a6", "a7", "a8"]);
  expect(names("kick a|", many)).toEqual(["a1", "a2", "a3", "a4", "a5", "a6"]);
  expect(names("kick a|", many, "a8")).toEqual(["a1", "a2", "a3", "a4", "a5", "a8"]);
  expect(names("kick a|", many, "gone")).toHaveLength(6);
});
