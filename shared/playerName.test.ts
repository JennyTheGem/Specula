import { expect, test } from "vitest";
import { isPlayerName, isServerName, samePlayer } from "./playerName.ts";

test("a player name has exactly the plain letters, digits and underscore", () => {
  const fine = Array.from({ length: 0x110000 }, (_, code) => String.fromCodePoint(code)).filter((letter) => isPlayerName(`a${letter}b`));
  expect(fine.join("")).toBe("0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ_abcdefghijklmnopqrstuvwxyz");
});

test.each([
  ["abc", true, true],
  ["a".repeat(16), true, true],
  ["ab", false, true],
  [".Mossfox", false, true],
  [`.${"a".repeat(15)}`, false, true],
  [`.${"a".repeat(16)}`, false, false],
  [".", false, false],
  ["a".repeat(17), false, false],
  ["@a", false, false],
  ["..Mossfox", false, false],
  ["Mossfox\n", false, false],
  ["", false, false],
  [["Mossfox"], false, false],
  [null, false, false],
])("%j is a player name: %s, and one a server can give: %s", (name, player, server) => expect([isPlayerName(name), isServerName(name)]).toEqual([player, server]));

test("names compare without case", () => {
  expect([samePlayer("Mossfox", "MOSSFOX"), samePlayer("Mossfox", "Mossfox_")]).toEqual([true, false]);
});
